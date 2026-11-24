import { and, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { docChunks, docPages, docSources, type DocSource } from "@shared/schema";
import type { Db } from "../db";
import type { Env } from "../env";
import { decryptSecret } from "../lib/crypto";
import { extractMarkdown, sha256, type Section } from "./extract";
import { GITHUB, GitHubRepo, type GitHubEndpoints } from "./github";
import { mapLimit } from "./net";
import { crawlWebsite } from "./website";

/** A sync that has said nothing for this long is treated as dead (the server stopped mid-run). */
const STALE_RUN_MS = 2 * 60 * 60 * 1000;
const GITHUB_CONCURRENCY = 8;
const MAX_ERRORS_REPORTED = 5;

export interface SyncStats {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  failed: number;
  skipped: number;
  /** Linked pages that don't exist (websites only). */
  missing: number;
}

export interface SyncOptions {
  github?: GitHubEndpoints;
}

interface StoredDoc {
  path: string;
  url: string;
  title: string;
  revision: string;
  bytes: number;
  sections: Section[];
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class DocSync {
  private readonly running = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly env: Env,
    private readonly opts: SyncOptions = {},
  ) {}

  isRunningHere(id: string): boolean {
    return this.running.has(id);
  }

  /**
   * Claims the source for one sync. The conditional update makes this safe across several
   * DemoIQ instances: only one wins, and a run abandoned by a stopped server expires.
   */
  private async claim(id: string): Promise<DocSource | null> {
    const staleBefore = new Date(Date.now() - STALE_RUN_MS);
    const [row] = await this.db
      .update(docSources)
      .set({
        lastSyncStatus: "running",
        lastSyncStartedAt: new Date(),
        lastSyncMessage: "Syncing…",
      })
      .where(and(eq(docSources.id, id), or(ne(docSources.lastSyncStatus, "running"), lt(docSources.lastSyncStartedAt, staleBefore))))
      .returning();
    return row ?? null;
  }

  /** Starts a sync in the background. Returns false if one is already running. */
  async start(id: string): Promise<boolean> {
    const source = await this.claim(id);
    if (!source) return false;
    this.running.add(id);
    void this.run(source).finally(() => this.running.delete(id));
    return true;
  }

  /** Runs a sync to the end (used by tests and the scheduler). */
  async syncNow(id: string): Promise<SyncStats | null> {
    const source = await this.claim(id);
    if (!source) return null;
    this.running.add(id);
    try {
      return await this.run(source);
    } finally {
      this.running.delete(id);
    }
  }

  private async run(source: DocSource): Promise<SyncStats> {
    const stats: SyncStats = {
      added: 0,
      updated: 0,
      unchanged: 0,
      removed: 0,
      failed: 0,
      skipped: 0,
      missing: 0,
    };
    const errors: string[] = [];
    const brokenLinks: string[] = [];
    const noteError = (where: string, err: unknown) => {
      stats.failed++;
      if (errors.length < MAX_ERRORS_REPORTED) errors.push(`${where}: ${describe(err)}`);
    };
    let revision: string | null = source.lastRevision;
    let note = "";
    try {
      const existing = new Map(
        (
          await this.db
            .select({
              id: docPages.id,
              path: docPages.path,
              revision: docPages.revision,
            })
            .from(docPages)
            .where(eq(docPages.sourceId, source.id))
        ).map((p) => [p.path, p]),
      );
      const keep = new Set<string>();
      const store = async (doc: StoredDoc) => {
        keep.add(doc.path);
        const prev = existing.get(doc.path);
        if (prev?.revision === doc.revision) {
          stats.unchanged++;
          return;
        }
        await this.savePage(source.id, prev?.id ?? null, doc);
        if (prev) stats.updated++;
        else stats.added++;
      };

      if (source.kind === "github") {
        const [owner, repo] = source.location.split("/") as [string, string];
        const token = source.token ? decryptSecret(source.token, this.env.ENCRYPTION_KEY) : null;
        const gh = new GitHubRepo(owner, repo, token, this.opts.github ?? GITHUB);
        const ref = await gh.resolve(source.branch);
        revision = ref.commit;
        const { files, missing } = await gh.listMarkdown(ref.tree, source.includePaths);
        if (missing.length) note += ` Folders not found: ${missing.join(", ")}.`;
        const wanted = files.filter((f) => !source.excludePatterns.some((p) => f.path.includes(p)));
        stats.skipped += files.length - wanted.length;
        const limited = wanted.slice(0, source.maxPages);
        if (wanted.length > limited.length) note += ` Stopped at the ${source.maxPages}-page limit (${wanted.length} files match).`;
        // Unchanged files are recognised by their git blob sha without downloading them.
        await mapLimit(limited, GITHUB_CONCURRENCY, async (f) => {
          if (existing.get(f.path)?.revision === f.sha) {
            keep.add(f.path);
            stats.unchanged++;
            return;
          }
          try {
            const text = await gh.readFile(ref.commit, f.path);
            const doc = extractMarkdown(text, f.path.split("/").pop()!);
            await store({
              path: f.path,
              url: gh.webUrl(ref.branch, f.path),
              title: doc.title,
              revision: f.sha,
              bytes: f.size,
              sections: doc.sections,
            });
          } catch (err) {
            keep.add(f.path); // keep the previous copy rather than lose it to a blip
            noteError(f.path, err);
          }
        });
      } else {
        const result = await crawlWebsite({
          start: source.location,
          scopes: source.includePaths,
          excludePatterns: source.excludePatterns,
          sitemapUrl: source.sitemapUrl,
          maxPages: source.maxPages,
          allowLocal: this.env.NODE_ENV !== "production",
          onPage: async (page) => {
            const body = page.sections.map((s) => `${s.heading}\n${s.text}`).join("\n\n");
            await store({
              path: page.url,
              url: page.url,
              title: page.title,
              revision: sha256(`${page.title}\n${body}`),
              bytes: body.length,
              sections: page.sections,
            });
          },
          onError: (url, err) => noteError(url, err),
          onMissing: (url) => {
            stats.missing++;
            if (brokenLinks.length < MAX_ERRORS_REPORTED) brokenLinks.push(url);
          },
        });
        for (const url of result.attempted) keep.add(url);
        if (brokenLinks.length) note += ` Broken links skipped: ${brokenLinks.join(", ")}${stats.missing > brokenLinks.length ? ", …" : ""}.`;
        if (result.capped) note += ` Stopped at the ${source.maxPages}-page limit.`;
        note += result.usedSitemap ? " Pages came from the sitemap." : " Pages were found by following links.";
      }

      const gone = [...existing.values()].filter((p) => !keep.has(p.path)).map((p) => p.id);
      for (let i = 0; i < gone.length; i += 500) {
        await this.db.delete(docPages).where(inArray(docPages.id, gone.slice(i, i + 500)));
      }
      stats.removed = gone.length;
      await this.finish(source.id, stats.failed ? "partial" : "ok", this.summary(stats, note, errors), stats, revision);
    } catch (err) {
      await this.finish(source.id, "error", `${describe(err)}${errors.length ? ` Also: ${errors.join("; ")}` : ""}`, stats, revision);
    }
    return stats;
  }

  private summary(s: SyncStats, note: string, errors: string[]): string {
    const parts = [`${s.added} added`, `${s.updated} updated`, `${s.unchanged} unchanged`, `${s.removed} removed`];
    if (s.failed) parts.push(`${s.failed} failed`);
    if (s.missing) parts.push(`${s.missing} not found`);
    const head = `${parts.join(", ")}.${note}`;
    return errors.length ? `${head} First errors: ${errors.join("; ")}` : head;
  }

  private async savePage(sourceId: string, existingId: string | null, doc: StoredDoc): Promise<void> {
    await this.db.transaction(async (tx) => {
      const values = {
        title: doc.title,
        url: doc.url,
        revision: doc.revision,
        bytes: doc.bytes,
        fetchedAt: new Date(),
      };
      let pageId = existingId;
      if (pageId) {
        await tx.update(docPages).set(values).where(eq(docPages.id, pageId));
        await tx.delete(docChunks).where(eq(docChunks.pageId, pageId));
      } else {
        const [row] = await tx
          .insert(docPages)
          .values({ sourceId, path: doc.path, ...values })
          .onConflictDoUpdate({
            target: [docPages.sourceId, docPages.path],
            set: values,
          })
          .returning({ id: docPages.id });
        pageId = row!.id;
        await tx.delete(docChunks).where(eq(docChunks.pageId, pageId));
      }
      const chunks = doc.sections.length ? doc.sections : [{ heading: doc.title, text: doc.title }];
      for (let i = 0; i < chunks.length; i += 200) {
        await tx.insert(docChunks).values(
          chunks.slice(i, i + 200).map((c, j) => ({
            pageId: pageId!,
            sourceId,
            position: i + j,
            heading: c.heading.slice(0, 500),
            text: c.text,
          })),
        );
      }
    });
  }

  private async finish(id: string, status: "ok" | "partial" | "error", message: string, stats: SyncStats, revision: string | null): Promise<void> {
    await this.db
      .update(docSources)
      .set({
        lastSyncStatus: status,
        lastSyncFinishedAt: new Date(),
        lastSyncMessage: message.slice(0, 4000),
        lastSyncStats: { ...stats },
        lastRevision: revision,
        pageCount: sql`(select count(*)::int from ${docPages} where ${docPages.sourceId} = ${id})`,
      })
      .where(eq(docSources.id, id));
  }

  /** Sources whose interval has passed since their last sync started. */
  async dueSources(now = new Date()): Promise<string[]> {
    const rows = await this.db
      .select({ id: docSources.id })
      .from(docSources)
      .where(
        and(
          eq(docSources.enabled, true),
          sql`${docSources.syncIntervalHours} > 0`,
          ne(docSources.lastSyncStatus, "running"),
          or(
            sql`${docSources.lastSyncStartedAt} is null`,
            sql`${docSources.lastSyncStartedAt} + make_interval(hours => ${docSources.syncIntervalHours}) <= ${now}`,
          ),
        ),
      );
    return rows.map((r) => r.id);
  }

  /**
   * A sync still marked running at startup belonged to a server that stopped mid-run.
   * DemoIQ runs as one instance, so it can't still be running anywhere.
   */
  async markInterrupted(): Promise<void> {
    await this.db
      .update(docSources)
      .set({
        lastSyncStatus: "error",
        lastSyncFinishedAt: new Date(),
        lastSyncMessage: "Interrupted because DemoIQ restarted. It runs again at the next scheduled time, or click Sync now.",
      })
      .where(eq(docSources.lastSyncStatus, "running"));
  }

  /** Checks every few minutes for due sources and syncs them one at a time. */
  startScheduler(everyMs = 5 * 60 * 1000): () => void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        for (const id of await this.dueSources()) await this.syncNow(id);
      } catch (err) {
        console.error("[docs] scheduler:", describe(err));
      } finally {
        busy = false;
      }
    };
    const first = setTimeout(() => void tick(), 60_000);
    const timer = setInterval(() => void tick(), everyMs);
    timer.unref();
    first.unref();
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }
}
