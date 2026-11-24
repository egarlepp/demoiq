import { desc, eq, inArray } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { docSourceBody, type DocSourceView } from "@shared/doc-sources";
import { docPages, docSources, products, type DocSource } from "@shared/schema";
import { requireAuth, requireRole } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import { searchDocs } from "../docs/search";
import type { DocSync } from "../docs/sync";
import { auditFromRequest } from "../lib/audit";
import { encryptSecret } from "../lib/crypto";
import { HttpError, ok, parseBody } from "../lib/http";

const idParam = z.string().uuid();

function view(row: DocSource): DocSourceView {
  const next =
    row.enabled && row.syncIntervalHours > 0
      ? row.lastSyncStartedAt
        ? new Date(row.lastSyncStartedAt.getTime() + row.syncIntervalHours * 3_600_000).toISOString()
        : new Date().toISOString()
      : null;
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    enabled: row.enabled,
    productSlugs: row.productSlugs,
    location: row.location,
    branch: row.branch,
    includePaths: row.includePaths,
    excludePatterns: row.excludePatterns,
    sitemapUrl: row.sitemapUrl,
    maxPages: row.maxPages,
    tokenSet: Boolean(row.token),
    syncIntervalHours: row.syncIntervalHours,
    lastSyncStatus: row.lastSyncStatus,
    lastSyncStartedAt: row.lastSyncStartedAt?.toISOString() ?? null,
    lastSyncFinishedAt: row.lastSyncFinishedAt?.toISOString() ?? null,
    lastSyncMessage: row.lastSyncMessage,
    lastSyncStats: row.lastSyncStats,
    lastRevision: row.lastRevision,
    pageCount: row.pageCount,
    nextSyncAt: row.lastSyncStatus === "running" ? null : next,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Search for any signed-in user (Rescue Me will use it in the integrations step). */
export function docsSearchRouter(db: Db): Router {
  const router = Router();
  router.use(requireAuth);
  router.get("/search", async (req, res) => {
    const q = z
      .object({
        q: z.string().trim().min(1).max(300),
        product: z.string().trim().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(8),
      })
      .parse(req.query);
    ok(res, await searchDocs(db, q.q, { productSlug: q.product, limit: q.limit }));
  });
  return router;
}

export function adminDocsRouter(db: Db, env: Env, sync: DocSync): Router {
  const router = Router();
  router.use(requireRole("admin"));

  async function load(id: string): Promise<DocSource> {
    const [row] = await db
      .select()
      .from(docSources)
      .where(eq(docSources.id, idParam.parse(id)))
      .limit(1);
    if (!row) throw new HttpError(404, "not_found", "Source not found");
    return row;
  }

  async function assertProducts(slugs: string[]): Promise<void> {
    if (!slugs.length) return;
    const found = await db.select({ slug: products.slug }).from(products).where(inArray(products.slug, slugs));
    const missing = slugs.filter((s) => !found.some((f) => f.slug === s));
    if (missing.length) throw new HttpError(400, "unknown_product", `Unknown products: ${missing.join(", ")}`);
  }

  function values(body: z.infer<typeof docSourceBody>, existing: DocSource | null) {
    const base = {
      kind: body.kind,
      name: body.name,
      enabled: body.enabled,
      productSlugs: [...new Set(body.productSlugs)],
      location: body.location,
      includePaths: [...new Set(body.includePaths)],
      excludePatterns: [...new Set(body.excludePatterns)],
      maxPages: body.maxPages,
      syncIntervalHours: body.syncIntervalHours,
    };
    if (body.kind === "github") {
      const token = body.clearToken ? null : body.token ? encryptSecret(body.token, env.ENCRYPTION_KEY) : (existing?.token ?? null);
      return { ...base, branch: body.branch, sitemapUrl: "", token };
    }
    return { ...base, branch: "", sitemapUrl: body.sitemapUrl, token: null };
  }

  router.get("/sources", async (_req, res) => {
    ok(res, (await db.select().from(docSources).orderBy(docSources.name)).map(view));
  });

  router.post("/sources", async (req, res) => {
    const body = parseBody(docSourceBody, req.body);
    await assertProducts(body.productSlugs);
    const [row] = await db
      .insert(docSources)
      .values({
        ...values(body, null),
        createdBy: req.user!.id,
        updatedBy: req.user!.id,
      })
      .returning();
    await auditFromRequest(db, req, {
      action: "docs.source_create",
      targetType: "doc_source",
      targetId: row!.id,
      detail: { kind: body.kind, location: body.location },
    });
    // A new source syncs straight away, so the admin sees whether the settings work.
    if (row!.enabled) await sync.start(row!.id);
    ok(res, view(await load(row!.id)), 201);
  });

  router.get("/sources/:id", async (req, res) => {
    ok(res, view(await load(String(req.params.id))));
  });

  router.put("/sources/:id", async (req, res) => {
    const existing = await load(String(req.params.id));
    const body = parseBody(docSourceBody, req.body);
    if (body.kind !== existing.kind) throw new HttpError(400, "kind_fixed", "A source's type can't change; add a new source instead");
    await assertProducts(body.productSlugs);
    const [row] = await db
      .update(docSources)
      .set({
        ...values(body, existing),
        updatedBy: req.user!.id,
        updatedAt: new Date(),
      })
      .where(eq(docSources.id, existing.id))
      .returning();
    await auditFromRequest(db, req, {
      action: "docs.source_update",
      targetType: "doc_source",
      targetId: existing.id,
    });
    ok(res, view(row!));
  });

  router.delete("/sources/:id", async (req, res) => {
    const existing = await load(String(req.params.id));
    if (existing.lastSyncStatus === "running") throw new HttpError(409, "sync_running", "Wait for the sync to finish, then delete the source");
    await db.delete(docSources).where(eq(docSources.id, existing.id));
    await auditFromRequest(db, req, {
      action: "docs.source_delete",
      targetType: "doc_source",
      targetId: existing.id,
      detail: { name: existing.name },
    });
    ok(res, { deleted: true });
  });

  router.post("/sources/:id/sync", async (req, res) => {
    const existing = await load(String(req.params.id));
    if (!(await sync.start(existing.id))) throw new HttpError(409, "sync_running", "A sync is already running for this source");
    await auditFromRequest(db, req, {
      action: "docs.source_sync",
      targetType: "doc_source",
      targetId: existing.id,
    });
    ok(res, view(await load(existing.id)), 202);
  });

  /** The most recently fetched pages, so an admin can see what a source picked up. */
  router.get("/sources/:id/pages", async (req, res) => {
    const existing = await load(String(req.params.id));
    const limit = z.coerce.number().int().min(1).max(500).default(100).parse(req.query.limit);
    ok(
      res,
      await db
        .select({
          id: docPages.id,
          path: docPages.path,
          url: docPages.url,
          title: docPages.title,
          fetchedAt: docPages.fetchedAt,
        })
        .from(docPages)
        .where(eq(docPages.sourceId, existing.id))
        .orderBy(desc(docPages.fetchedAt), docPages.path)
        .limit(limit),
    );
  });

  return router;
}
