/**
 * Documentation sources: extraction, crawling rules, and full syncs against a fake GitHub
 * (API + raw) and a fake documentation website on localhost. Needs TEST_DATABASE_URL.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { eq, sql } from "drizzle-orm";
import express, { type Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docChunks, docPages, docSources, products } from "@shared/schema";
import { createApp } from "./app";
import { createFirstAdmin } from "./first-admin";
import { createDb, runMigrations, type Db } from "./db";
import { extractHtml, extractMarkdown, splitSections } from "./docs/extract";
import { isPrivateAddress } from "./docs/net";
import { searchDocs } from "./docs/search";
import { DocSync } from "./docs/sync";
import { defaultScope, normalizeUrl, parseRobots, robotsAllows } from "./docs/website";
import { loadEnv } from "./env";
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

describe("extractMarkdown", () => {
  it("takes the title from front matter and drops MDX noise", () => {
    const doc = extractMarkdown(
      [
        "---",
        'title: "Install Insight"',
        "sidebar_label: Install",
        "---",
        'import Tabs from "@theme/Tabs";',
        "",
        "# Ignored H1",
        "",
        ":::note",
        "Run the installer as an administrator so the services can register.",
        ":::",
        "",
        "## Requirements",
        "",
        "| A | B |",
        "|---|---|",
        "| SQL Server | 2019 or later |",
        "",
        "<Tabs>",
        "See [the guide](https://example.com) and ![a picture](x.png) for details.",
        "</Tabs>",
      ].join("\n"),
      "install.md",
    );
    expect(doc.title).toBe("Install Insight");
    const all = doc.sections.map((s) => `${s.heading}: ${s.text}`).join("\n");
    expect(all).not.toContain("import Tabs");
    expect(all).not.toContain(":::");
    expect(all).not.toContain("|---|");
    expect(all).not.toContain("<Tabs>");
    expect(all).toContain("See the guide and");
    expect(all).toContain("Run the installer");
  });

  it("falls back to the first H1, then the file name", () => {
    expect(extractMarkdown("# Overview\n\nText", "a.md").title).toBe("Overview");
    expect(extractMarkdown("Just text", "getting-started.mdx").title).toBe("getting started");
  });
});

describe("splitSections", () => {
  it("merges tiny sections and splits huge ones", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${"word ".repeat(30)}`).join("\n\n");
    const sections = splitSections(["# A", "short", "# B", "also short", "# C", long], "Doc");
    expect(sections.length).toBeGreaterThan(2);
    for (const s of sections) expect(s.text.length).toBeLessThanOrEqual(2600);
    // "A" and "B" are under the minimum, so they don't stand alone.
    expect(sections.filter((s) => s.text === "short")).toHaveLength(0);
  });
});

describe("extractHtml", () => {
  it("reads the main content, its headings and links, and skips navigation", () => {
    const page = extractHtml(
      `<html><head><title>Alerts | Docs</title><meta name="robots" content="noindex,follow"></head><body>
        <nav><a href="/nav-only">Nav</a> Menu text</nav>
        <main><h1>Alerts</h1><p>Alerts tell you about risky changes.</p><h2>Email</h2><p>Send alerts by <a href="email.html#top">email</a>.</p>
        <script>var x = 1;</script></main><footer>Copyright</footer></body></html>`,
      "https://docs.example.com/auditor/alerts.html",
    );
    expect(page.title).toBe("Alerts");
    const text = page.sections.map((s) => s.text).join(" ");
    expect(text).toContain("risky changes");
    expect(text).not.toContain("Menu text");
    expect(text).not.toContain("var x");
    expect(text).not.toContain("Copyright");
    expect(page.links).toContain("email.html#top");
    expect(page.noindex).toBe(true);
  });
});

describe("crawl rules", () => {
  it("normalizes URLs and finds the default scope", () => {
    expect(normalizeUrl("https://d.x.com/a/index.html?x=1#y")).toBe("https://d.x.com/a/");
    expect(normalizeUrl("mailto:a@b.c")).toBeNull();
    expect(defaultScope("https://d.x.com/product/intro")).toBe("https://d.x.com/product/");
    expect(defaultScope("https://d.x.com/product/")).toBe("https://d.x.com/product/");
  });

  it("applies robots.txt rules for * and DemoIQ", () => {
    const rules = parseRobots("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/public\n");
    expect(robotsAllows(rules, "/docs")).toBe(true);
    expect(robotsAllows(rules, "/private/x")).toBe(false);
    expect(robotsAllows(rules, "/private/public/x")).toBe(true);
  });

  it("treats private and link-local addresses as private", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "192.168.0.1", "172.20.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress("140.82.112.3")).toBe(false);
  });
});

async function listen(app: Express): Promise<{ base: string; close: () => Promise<void> }> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

interface FakeFile {
  content: string;
  sha: string;
}

/** Enough of the GitHub REST API and raw.githubusercontent.com for one repository. */
function fakeGitHub() {
  const files = new Map<string, FakeFile>();
  const rawHits: string[] = [];
  let commit = "c1";
  let authSeen: string | undefined;
  const app = express();

  /** Trees are derived from the file list: one tree per folder, its sha being the folder path with "~" for "/". */
  const treeSha = (folder: string) => `tree:${folder.replaceAll("/", "~")}`;
  const treeFor = (folder: string, recursive: boolean) => {
    const prefix = folder ? `${folder}/` : "";
    const entries = new Map<string, { path: string; type: "blob" | "tree"; sha: string; size?: number }>();
    for (const [path, f] of files) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const parts = rest.split("/");
      if (recursive) {
        for (let i = 1; i < parts.length; i++) {
          const dir = parts.slice(0, i).join("/");
          entries.set(dir, { path: dir, type: "tree", sha: treeSha(`${prefix}${dir}`) });
        }
        entries.set(rest, { path: rest, type: "blob", sha: f.sha, size: f.content.length });
      } else if (parts.length > 1) {
        entries.set(parts[0]!, { path: parts[0]!, type: "tree", sha: treeSha(`${prefix}${parts[0]}`) });
      } else {
        entries.set(rest, { path: rest, type: "blob", sha: f.sha, size: f.content.length });
      }
    }
    return { sha: treeSha(folder), tree: [...entries.values()], truncated: false };
  };

  app.get("/api/repos/acme/docs", (req, res) => {
    authSeen = req.headers.authorization;
    res.json({ default_branch: "dev" });
  });
  app.get("/api/repos/acme/docs/branches/:name", (req, res) => {
    if (req.params.name !== "dev") return res.status(404).json({ message: "Branch not found" });
    res.json({ commit: { sha: commit, commit: { tree: { sha: "tree:" } } } });
  });
  app.get("/api/repos/acme/docs/git/trees/:sha", (req, res) => {
    const sha = String(req.params.sha);
    if (!sha.startsWith("tree:")) return res.status(404).end();
    res.json(treeFor(sha.slice(5).replaceAll("~", "/"), req.query.recursive === "1"));
  });
  app.get(/^\/raw\/acme\/docs\/([^/]+)\/(.+)$/, (req, res) => {
    const params = req.params as unknown as Record<string, string>;
    const path = decodeURIComponent(params[1]!);
    rawHits.push(path);
    const f = files.get(path);
    if (!f) return res.status(404).end();
    res.type("text/plain").send(f.content);
  });

  return {
    app,
    files,
    rawHits,
    setCommit: (c: string) => {
      commit = c;
    },
    authSeen: () => authSeen,
  };
}

/** A small documentation site with a sitemap-less link graph and a robots.txt. */
function fakeSite() {
  const pages = new Map<string, string>();
  /** Paths that answer 500, as a server having a bad moment would. */
  const failing = new Set<string>();
  const app = express();
  app.get("/robots.txt", (_req, res) => res.type("text/plain").send("User-agent: *\nDisallow: /docs/secret\n"));
  app.get("/sitemap.xml", (_req, res) => res.status(404).end());
  app.get(/.*/, (req, res) => {
    if (failing.has(req.path)) return res.status(500).send("oops");
    const html = pages.get(req.path);
    if (!html) return res.status(404).type("text/html").send("<p>missing</p>");
    res.type("text/html").send(html);
  });
  const page = (title: string, body: string, links: string[] = []) =>
    `<html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main><h1>${title}</h1><p>${body}</p>${links
      .map((l) => `<a href="${l}">${l}</a>`)
      .join(" ")}</main></body></html>`;
  pages.set("/docs/", page("Docs home", "Welcome to the threat prevention documentation for every product.", ["intro.html", "setup/", "secret/", "/blog/news"]));
  pages.set("/docs/intro.html", page("Introduction", "Threat Prevention watches Active Directory for brute force attacks and lockouts."));
  pages.set("/docs/setup/", page("Setup", "Install the agent on each domain controller, then open the console.", ["../intro.html", "broken.html"]));
  pages.set("/docs/secret/", page("Secret", "This page is disallowed by robots.txt and must not be fetched."));
  pages.set("/blog/news", page("News", "Out of scope for the docs source."));
  return { app, pages, failing, page };
}

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("documentation sources", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "33".repeat(32),
  });
  let db: Db;
  let closeDb: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let sync: DocSync;
  const gh = fakeGitHub();
  const site = fakeSite();
  let ghServer: Awaited<ReturnType<typeof listen>>;
  let siteServer: Awaited<ReturnType<typeof listen>>;

  beforeAll(async () => {
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    closeDb = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
    await createFirstAdmin(db, { email: "admin@example.com", password: "admin-password-123" });
    await db.insert(products).values([
      { slug: "auditor", name: "Auditor", family: "Data security" },
      { slug: "threat-prevention", name: "Threat Prevention", family: "Identity" },
    ]);
    ghServer = await listen(gh.app);
    siteServer = await listen(site.app);
    sync = new DocSync(db, env, { github: { api: `${ghServer.base}/api`, raw: `${ghServer.base}/raw`, web: "https://github.example" } });
    app = createApp({ db, pool: created.pool, env, docSync: sync });
  });

  afterAll(async () => {
    await ghServer?.close();
    await siteServer?.close();
    await closeDb?.();
  });

  const admin = async () => {
    const agent = await csrfAgent(app);
    expect((await agent.post("/api/auth/login").send({ email: "admin@example.com", password: "admin-password-123" })).status).toBe(200);
    await withCsrf(agent);
    return agent;
  };

  const waitForSync = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const [row] = await db.select().from(docSources).where(eq(docSources.id, id));
      if (row && row.lastSyncStatus !== "running") return row;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("sync did not finish");
  };

  it("syncs a GitHub repository, skips unchanged files and removes deleted ones", async () => {
    gh.files.set("docs/insight/2.0/install.md", { sha: "s1", content: "---\ntitle: Install Insight\n---\n\n## Requirements\n\nInsight needs SQL Server Reporting Services for reports." });
    gh.files.set("docs/insight/2.0/alerts.mdx", { sha: "s2", content: "# Alerts\n\nAlerts notify you about suspicious permission changes." });
    gh.files.set("docs/insight/2.0/drafts/wip.md", { sha: "s3", content: "# Work in progress\n\nNot ready." });
    gh.files.set("docs/insight/2.0/logo.png", { sha: "s4", content: "binary" });
    gh.files.set("docs/other/readme.md", { sha: "s5", content: "# Other\n\nOutside the include path." });

    const agent = await admin();
    const created = await agent.post("/api/admin/docs/sources").send({
      kind: "github",
      name: "Acme docs (Insight)",
      location: "https://github.com/acme/docs.git",
      includePaths: ["/docs/insight/2.0/", "docs/missing"],
      excludePatterns: ["/drafts/"],
      productSlugs: ["auditor"],
      token: "ghp_secret_token_value",
    });
    expect(created.status).toBe(201);
    const view = created.body.data;
    expect(view.location).toBe("acme/docs");
    expect(view.includePaths).toEqual(["docs/insight/2.0", "docs/missing"]);
    expect(view.tokenSet).toBe(true);
    expect(JSON.stringify(view)).not.toContain("ghp_secret");

    const [stored] = await db.select().from(docSources).where(eq(docSources.id, view.id));
    expect(stored!.token).not.toContain("ghp_secret");

    const done = await waitForSync(view.id);
    expect(done.lastSyncStatus).toBe("ok");
    expect(done.lastSyncStats).toMatchObject({ added: 2, skipped: 1, removed: 0 });
    expect(done.lastSyncMessage).toContain("Folders not found: docs/missing");
    expect(done.lastRevision).toBe("c1");
    expect(done.pageCount).toBe(2);
    expect(gh.authSeen() ?? "").toBe("Bearer ghp_secret_token_value");

    const pages = await agent.get(`/api/admin/docs/sources/${view.id}/pages`);
    expect(pages.body.data.map((p: { path: string }) => p.path).sort()).toEqual(["docs/insight/2.0/alerts.mdx", "docs/insight/2.0/install.md"]);
    const install = pages.body.data.find((p: { path: string }) => p.path.endsWith("install.md"));
    expect(install.title).toBe("Install Insight");
    expect(install.url).toBe("https://github.example/acme/docs/blob/dev/docs/insight/2.0/install.md");

    // Second run: one file changed, one deleted, one unchanged (not downloaded again).
    gh.rawHits.length = 0;
    gh.setCommit("c2");
    gh.files.set("docs/insight/2.0/alerts.mdx", { sha: "s2b", content: "# Alerts\n\nAlerts can also be sent to Microsoft Teams channels." });
    gh.files.delete("docs/insight/2.0/install.md");
    gh.files.set("docs/insight/2.0/reports.md", { sha: "s6", content: "# Reports\n\nSubscriptions deliver reports on a schedule." });
    const stats = await sync.syncNow(view.id);
    expect(stats).toMatchObject({ added: 1, updated: 1, removed: 1, unchanged: 0 });
    expect(gh.rawHits.sort()).toEqual(["docs/insight/2.0/alerts.mdx", "docs/insight/2.0/reports.md"]);

    gh.rawHits.length = 0;
    expect(await sync.syncNow(view.id)).toMatchObject({ added: 0, updated: 0, unchanged: 2, removed: 0 });
    expect(gh.rawHits).toEqual([]);

    // Chunks follow their pages: the old Alerts text is gone.
    const hits = await searchDocs(db, "Teams channels");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.title).toBe("Alerts");
    expect(hits[0]!.snippet).toContain("⟦");
    expect(await searchDocs(db, "suspicious permission")).toHaveLength(0);
  });

  it("keeps the saved token on a blank edit and removes it on request", async () => {
    const agent = await admin();
    const [row] = await db.select().from(docSources).where(eq(docSources.kind, "github"));
    const base = { kind: "github", name: row!.name, location: "acme/docs", includePaths: ["docs/insight/2.0"], productSlugs: ["auditor"] };
    const kept = await agent.put(`/api/admin/docs/sources/${row!.id}`).send({ ...base, token: "" });
    expect(kept.status).toBe(200);
    expect(kept.body.data.tokenSet).toBe(true);
    const cleared = await agent.put(`/api/admin/docs/sources/${row!.id}`).send({ ...base, clearToken: true });
    expect(cleared.body.data.tokenSet).toBe(false);
    const kindChange = await agent.put(`/api/admin/docs/sources/${row!.id}`).send({ ...base, kind: "website", location: "https://x.example/" });
    expect(kindChange.status).toBe(400);
    const unknown = await agent.put(`/api/admin/docs/sources/${row!.id}`).send({ ...base, productSlugs: ["nope"] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("unknown_product");
  });

  it("reports a missing branch as an error without touching stored pages", async () => {
    const [row] = await db.select().from(docSources).where(eq(docSources.kind, "github"));
    await db.update(docSources).set({ branch: "main" }).where(eq(docSources.id, row!.id));
    await sync.syncNow(row!.id);
    const [after] = await db.select().from(docSources).where(eq(docSources.id, row!.id));
    expect(after!.lastSyncStatus).toBe("error");
    expect(after!.lastSyncMessage).toContain("branch main");
    expect(after!.pageCount).toBe(2);
    await db.update(docSources).set({ branch: "" }).where(eq(docSources.id, row!.id));
  });

  it("crawls a website by links within its folder, honouring robots.txt", async () => {
    const agent = await admin();
    const created = await agent.post("/api/admin/docs/sources").send({
      kind: "website",
      name: "Threat Prevention docs",
      location: `${siteServer.base}/docs/`,
      productSlugs: ["threat-prevention"],
      syncIntervalHours: 12,
    });
    expect(created.status).toBe(201);
    const done = await waitForSync(created.body.data.id);
    // Setup links to a page that 404s: a broken link on the site, not a failed sync.
    expect(done.lastSyncStatus).toBe("ok");
    expect(done.lastSyncStats).toMatchObject({ added: 3, missing: 1, failed: 0 });
    expect(done.lastSyncMessage).toContain("following links");
    expect(done.lastSyncMessage).toContain("Broken links skipped: http://127.0.0.1");
    expect(done.lastSyncMessage).toContain("/docs/setup/broken.html");
    const pages = await db.select().from(docPages).where(eq(docPages.sourceId, done.id));
    expect(pages.map((p) => new URL(p.url).pathname).sort()).toEqual(["/docs/", "/docs/intro.html", "/docs/setup/"]);

    // A page that fails next time keeps its stored copy, and the sync reports it.
    site.failing.add("/docs/intro.html");
    expect(await sync.syncNow(done.id)).toMatchObject({ failed: 1, removed: 0 });
    expect(await db.select().from(docPages).where(eq(docPages.sourceId, done.id))).toHaveLength(3);
    const [partial] = await db.select().from(docSources).where(eq(docSources.id, done.id));
    expect(partial!.lastSyncStatus).toBe("partial");
    expect(partial!.lastSyncMessage).toContain("intro.html: HTTP 500");
    site.failing.clear();

    // A page that now 404s is removed.
    site.pages.delete("/docs/intro.html");
    expect(await sync.syncNow(done.id)).toMatchObject({ removed: 1, missing: 2 });
    site.pages.set("/docs/intro.html", site.page("Introduction", "Threat Prevention watches Active Directory for brute force attacks and lockouts."));
    expect(await sync.syncNow(done.id)).toMatchObject({ added: 1 });

    // But a page no longer linked from anywhere is removed.
    site.pages.set("/docs/", site.page("Docs home", "Welcome to the threat prevention documentation for every product.", ["setup/"]));
    site.pages.set("/docs/setup/", site.page("Setup", "Install the agent on each domain controller, then open the console."));
    expect(await sync.syncNow(done.id)).toMatchObject({ removed: 1, failed: 0 });
  });

  it("uses the sitemap when the site has one", async () => {
    const sitemapSite = express();
    let base = "";
    sitemapSite.get("/sitemap.xml", (_req, res) =>
      res.type("application/xml").send(`<?xml version="1.0"?><urlset><url><loc>${base}/kb/a</loc></url><url><loc>${base}/kb/b</loc></url><url><loc>${base}/other/c</loc></url></urlset>`),
    );
    sitemapSite.get(["/kb/a", "/kb/b"], (_req, res) => res.type("text/html").send(site.page("KB article", "Knowledge base article about resetting the agent cache.")));
    const s = await listen(sitemapSite);
    base = s.base;
    try {
      const [row] = await db
        .insert(docSources)
        .values({ kind: "website", name: "KB", location: `${base}/kb/`, sitemapUrl: "", syncIntervalHours: 0 })
        .returning();
      const stats = await sync.syncNow(row!.id);
      expect(stats).toMatchObject({ added: 2, failed: 0 });
      const [after] = await db.select().from(docSources).where(eq(docSources.id, row!.id));
      expect(after!.lastSyncMessage).toContain("sitemap");
    } finally {
      await s.close();
    }
  });

  it("filters search by product and leaves out disabled sources", async () => {
    const agent = await admin();
    const tp = await agent.get("/api/docs/search").query({ q: "domain controller", product: "threat-prevention" });
    expect(tp.status).toBe(200);
    expect(tp.body.data[0].sourceName).toBe("Threat Prevention docs");
    expect((await agent.get("/api/docs/search").query({ q: "domain controller", product: "auditor" })).body.data).toHaveLength(0);
    // A question worded differently from the docs still finds them: when no page has every word, any word counts.
    const loose = await agent.get("/api/docs/search").query({ q: "which console do I open after installing", product: "threat-prevention" });
    expect(loose.body.data[0].title).toBe("Setup");
    // The KB source has no products, so it matches any product.
    expect((await agent.get("/api/docs/search").query({ q: "agent cache", product: "auditor" })).body.data.length).toBeGreaterThan(0);

    const [kb] = await db.select().from(docSources).where(eq(docSources.name, "KB"));
    await db.update(docSources).set({ enabled: false }).where(eq(docSources.id, kb!.id));
    expect((await agent.get("/api/docs/search").query({ q: "cache" })).body.data).toHaveLength(0);
    expect((await request(app).get("/api/docs/search").query({ q: "agent" })).status).toBe(401);
  });

  it("refuses a second sync or a delete while one is running, and cleans up on delete", async () => {
    const agent = await admin();
    const [row] = await db.select().from(docSources).where(eq(docSources.name, "Threat Prevention docs"));
    await db.update(docSources).set({ lastSyncStatus: "running", lastSyncStartedAt: new Date() }).where(eq(docSources.id, row!.id));
    expect((await agent.post(`/api/admin/docs/sources/${row!.id}/sync`)).status).toBe(409);
    expect((await agent.delete(`/api/admin/docs/sources/${row!.id}`)).status).toBe(409);
    expect(await sync.dueSources(new Date(Date.now() + 100 * 3_600_000))).not.toContain(row!.id);

    // A run left over from a stopped server can be taken over once it is stale.
    await db.update(docSources).set({ lastSyncStartedAt: new Date(Date.now() - 3 * 3_600_000) }).where(eq(docSources.id, row!.id));
    expect(await sync.syncNow(row!.id)).not.toBeNull();

    await sync.markInterrupted(); // nothing running: no change
    const del = await agent.delete(`/api/admin/docs/sources/${row!.id}`);
    expect(del.status).toBe(200);
    expect(await db.select().from(docChunks).where(eq(docChunks.sourceId, row!.id))).toHaveLength(0);
  });

  it("schedules sources by their interval and is admin-only", async () => {
    const due = await sync.dueSources(new Date(Date.now() + 25 * 3_600_000));
    const [github] = await db.select().from(docSources).where(eq(docSources.kind, "github"));
    expect(due).toContain(github!.id);
    expect(await sync.dueSources(new Date())).not.toContain(github!.id);
    const [kb] = await db.select().from(docSources).where(eq(docSources.name, "KB"));
    expect(due).not.toContain(kb!.id); // disabled, and interval 0

    const list = await (await admin()).get("/api/admin/docs/sources");
    expect(list.body.data.length).toBe(2);
    const views = list.body.data as { kind: string; nextSyncAt: string | null }[];
    expect(views.find((v) => v.kind === "github")!.nextSyncAt).not.toBeNull();
    expect(views.find((v) => v.kind === "website")!.nextSyncAt).toBeNull();
    expect((await request(app).get("/api/admin/docs/sources")).status).toBe(401);
  });
});
