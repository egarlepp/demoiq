/**
 * Requesting a POC in CriteriaIQ from a finished demo, against a fake CriteriaIQ on localhost that
 * answers like /api/v1/evaluation-requests. Needs TEST_DATABASE_URL.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { sql } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFirstAdmin } from "./first-admin";
import { createApp } from "./app";
import { importSeed } from "./content/import";
import { readTestContent } from "./test-fixtures/content";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

const KEY = "ciq-key-" + "b".repeat(32);
/** A 1x1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==",
  "base64",
);

/** A fake CriteriaIQ. Requests are kept by externalRef, like the real one. */
async function startFakeCriteriaIq() {
  const posts: Record<string, unknown>[] = [];
  const queries: string[] = [];
  const byRef = new Map<string, number>();
  let mode: "ok" | "unknown_user" | "no_scope" = "ok";
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (req.headers.authorization !== `Bearer ${KEY}`)
      return res.status(401).json({ message: "Invalid or revoked API key" });
    if (mode === "no_scope") return res.status(403).json({ message: "This API key does not have access" });
    next();
  });
  app.get("/api/v1/evaluation-requests/options", (req, res) => {
    const account = typeof req.query.account === "string" ? req.query.account : "";
    queries.push(account);
    const accounts =
      account.length >= 2
        ? [{ id: 5, name: "Acme Corp" }].filter((a) => a.name.toLowerCase().includes(account.toLowerCase()))
        : [];
    res.json({
      data: {
        accounts,
        solutions: [
          {
            id: 11,
            name: "Acme Insight",
            iconName: null,
            graphicUrl: "/api/files/system/solution-icons/auditor.png",
            solutionType: "Solution",
            description: "Change auditing",
            components: [
              { id: 1, name: "Entra ID", description: "Entra ID changes" },
              { id: 2, name: "SharePoint", description: "SharePoint permissions" },
            ],
          },
          { id: 12, name: "Something Else", iconName: "ShieldCheck", graphicUrl: null, description: "Other things" },
        ],
      },
    });
  });
  app.get("/api/files/system/solution-icons/auditor.png", (_req, res) => {
    res.type("image/png").send(PNG);
  });
  app.post("/api/v1/evaluation-requests", (req, res) => {
    const body = req.body as { requesterEmail: string; customerId: number; solutionIds: number[]; externalRef: string };
    posts.push(req.body as Record<string, unknown>);
    if (mode === "unknown_user")
      return res.status(404).json({ code: "requester_not_found", message: "No such requester" });
    if (body.customerId !== 5) return res.status(404).json({ code: "account_not_found", message: "Account not found" });
    const prior = byRef.get(body.externalRef);
    const id = prior ?? 40 + byRef.size + 1;
    byRef.set(body.externalRef, id);
    res
      .status(prior ? 200 : 201)
      .json({ data: { id, status: "open", created: !prior, url: `https://ciq.test/project?requestId=${id}` } });
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    posts,
    queries,
    byRef,
    setMode: (m: typeof mode) => {
      mode = m;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("CriteriaIQ POC requests", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "44".repeat(32),
  });
  let db: Db;
  let closeDb: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let ciq: Awaited<ReturnType<typeof startFakeCriteriaIq>>;
  let slug = "";

  const VALID = {
    customerId: 5,
    solutionIds: [11],
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    topReasons: "Wants access reviews on their own servers",
    compellingEvent: "Audit in Q1",
  };

  beforeAll(async () => {
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    closeDb = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
    await createFirstAdmin(db, { email: "admin@example.com", password: "admin-password-123" });
    await importSeed(db, await readTestContent(), null);
    ciq = await startFakeCriteriaIq();
    app = createApp({ db, pool: created.pool, env });
    const admin = await signIn("admin@example.com", "admin-password-123");
    for (const email of ["SE@Example.com", "other@example.com"]) {
      await admin.post("/api/admin/users").send({ email, displayName: "SE", role: "se", password: "se-password-1234" });
    }
    slug = ((await admin.get("/api/content/catalog")).body.data as { products: { slug: string }[] }).products[0]!.slug;
  });

  afterAll(async () => {
    await ciq?.close();
    await closeDb?.();
  });

  beforeEach(() => {
    ciq.posts.length = 0;
    ciq.queries.length = 0;
    ciq.setMode("ok");
  });

  async function signIn(email: string, password: string) {
    const agent = await csrfAgent(app);
    expect((await agent.post("/api/auth/login").send({ email, password })).status).toBe(200);
    await withCsrf(agent);
    return agent;
  }

  async function startDemo(agent: request.Agent) {
    const demo = (await agent.post("/api/demos").send({ productSlug: slug, prospectName: "Acme" })).body.data as {
      id: string;
    };
    await agent.patch(`/api/demos/${demo.id}`).send({ started: true });
    return demo.id;
  }

  async function finishDemo(agent: request.Agent) {
    const id = await startDemo(agent);
    expect((await agent.post(`/api/demos/${id}/complete`).send({ nextStep: "POC or trial" })).status).toBe(200);
    return id;
  }

  async function configure() {
    const admin = await signIn("admin@example.com", "admin-password-123");
    for (const [key, value] of Object.entries({ "criteriaiq.baseUrl": ciq.url, "criteriaiq.apiKey": KEY })) {
      expect((await admin.put(`/api/admin/settings/${key}`).send({ value })).status).toBe(200);
    }
    return admin;
  }

  it("stays out of the way until CriteriaIQ is set up", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    const id = await finishDemo(se);
    expect((await se.get(`/api/demos/${id}/criteriaiq/options`)).body.data).toEqual({
      configured: false,
      accounts: [],
      solutions: [],
    });
    const res = await se.post(`/api/demos/${id}/criteriaiq`).send(VALID);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("criteriaiq_not_configured");
    const admin = await signIn("admin@example.com", "admin-password-123");
    expect((await admin.post("/api/admin/criteriaiq/test")).body.data.ok).toBe(false);
  });

  it("tests the connection without creating anything", async () => {
    const admin = await configure();
    expect((await admin.post("/api/admin/criteriaiq/test")).body.data).toEqual({ ok: true, solutions: 2 });
    expect(ciq.posts).toHaveLength(0);
    ciq.setMode("no_scope");
    expect((await admin.post("/api/admin/criteriaiq/test")).body.data.message).toContain("Project requests only (DemoIQ)");
    const se = await signIn("se@example.com", "se-password-1234");
    expect((await se.post("/api/admin/criteriaiq/test")).status).toBe(403);
  });

  it("lists solutions, and accounts once two letters are typed", async () => {
    await configure();
    const se = await signIn("se@example.com", "se-password-1234");
    const id = await finishDemo(se);
    const short = await se.get(`/api/demos/${id}/criteriaiq/options?account=A`);
    expect(short.body.data).toMatchObject({
      configured: true,
      accounts: [],
      solutions: [{ id: 11, name: "Acme Insight" }, { id: 12 }],
    });
    const res = await se.get(`/api/demos/${id}/criteriaiq/options?account=acme`);
    expect(res.body.data.accounts).toEqual([{ id: 5, name: "Acme Corp" }]);
    expect(ciq.queries).toEqual(["A", "acme"]);
  });

  it("files the request for the presenter once, and links to it", async () => {
    await configure();
    const se = await signIn("se@example.com", "se-password-1234");
    const id = await finishDemo(se);
    const res = await se.post(`/api/demos/${id}/criteriaiq`).send(VALID);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      criteriaiqRequestId: 41,
      criteriaiqUrl: "https://ciq.test/project?requestId=41",
    });
    expect(res.body.data.criteriaiqRequestedAt).toBeTruthy();
    expect(ciq.posts[0]).toEqual({ ...VALID, requesterEmail: "se@example.com", externalRef: `demoiq:demo:${id}` });

    const again = await se.post(`/api/demos/${id}/criteriaiq`).send(VALID);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("criteriaiq_already_requested");
    expect(ciq.posts).toHaveLength(1);

    const audit = await db.execute(
      sql`select detail from audit_log where action = 'demo.criteriaiq_request' and target_id = ${id}`,
    );
    expect(audit.rows).toEqual([{ detail: { ok: true, requestId: 41, customerId: 5 } }]);
  });

  it("shows CriteriaIQ's reason when it refuses, and leaves the demo as it was", async () => {
    await configure();
    const se = await signIn("se@example.com", "se-password-1234");
    const id = await finishDemo(se);
    ciq.setMode("unknown_user");
    const res = await se.post(`/api/demos/${id}/criteriaiq`).send(VALID);
    expect(res.status).toBe(502);
    expect(res.body.error).toMatchObject({ code: "criteriaiq_refused" });
    expect(res.body.error.message).toContain("se@example.com");
    ciq.setMode("ok");
    const badAccount = await se.post(`/api/demos/${id}/criteriaiq`).send({ ...VALID, customerId: 6 });
    expect(badAccount.body.error.message).toContain("no longer has that account");
    expect((await se.get(`/api/demos/${id}`)).body.data.criteriaiqRequestId).toBeNull();
  });

  it("validates the body, and only for the presenter's finished demo", async () => {
    await configure();
    const se = await signIn("se@example.com", "se-password-1234");
    const id = await finishDemo(se);
    for (const body of [
      { ...VALID, endDate: "2026-11-30" },
      { ...VALID, startDate: "12/01/2026" },
      { ...VALID, solutionIds: [] },
      { ...VALID, compellingEvent: "  " },
    ]) {
      expect((await se.post(`/api/demos/${id}/criteriaiq`).send(body)).status).toBe(400);
    }
    const running = await startDemo(se);
    expect((await se.post(`/api/demos/${running}/criteriaiq`).send(VALID)).status).toBe(409);
    const other = await signIn("other@example.com", "se-password-1234");
    expect((await other.post(`/api/demos/${id}/criteriaiq`).send(VALID)).status).toBe(404);
    const admin = await signIn("admin@example.com", "admin-password-123");
    expect((await admin.post(`/api/demos/${id}/criteriaiq`).send(VALID)).status).toBe(403);
    expect(ciq.posts).toHaveLength(0);
  });
  it("copies CriteriaIQ's graphics and icons onto the matching DemoIQ solutions", async () => {
    const admin = await configure();
    const view = (await admin.get("/api/admin/criteriaiq/icons")).body.data as {
      solutions: { id: number; icon: string | null; hasGraphic: boolean }[];
      products: { slug: string; name: string; match: number | null }[];
    };
    expect(view.solutions).toEqual([
      { id: 11, name: "Acme Insight", icon: null, hasGraphic: true },
      { id: 12, name: "Something Else", icon: "shield-check", hasGraphic: false },
    ]);
    const auditor = view.products.filter((p) => p.name.includes("Insight"));
    expect(auditor.length).toBeGreaterThan(1);
    expect(auditor.every((p) => p.match === 11)).toBe(true);
    const other = view.products.find((p) => !p.name.includes("Insight"))!;
    expect(other.match).toBeNull();

    const res = await admin.post("/api/admin/criteriaiq/icons").send({
      pairs: [
        { productSlug: auditor[0]!.slug, solutionId: 11 },
        { productSlug: other.slug, solutionId: 12 },
        { productSlug: "no-such-solution", solutionId: 12 },
        { productSlug: other.slug, solutionId: 99 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.data.updated).toEqual([
      { slug: auditor[0]!.slug, from: "graphic" },
      { slug: other.slug, from: "icon" },
    ]);
    expect(res.body.data.skipped).toHaveLength(2);

    const items = (await admin.get("/api/admin/content/product")).body.data as {
      slug: string;
      icon: string | null;
      iconColor: string | null;
      image: string | null;
    }[];
    expect(items.find((p) => p.slug === auditor[0]!.slug)!.image).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(items.find((p) => p.slug === other.slug)).toMatchObject({ icon: "shield-check", iconColor: "#2563eb", image: null });
    // Each copy is a version the admin can restore.
    const versions = (await admin.get(`/api/admin/content/product/${other.slug}/versions`)).body.data as { action: string }[];
    expect(versions.map((v) => v.action)).toContain("icon-from-criteriaiq");

    const se = await signIn("se@example.com", "se-password-1234");
    expect((await se.get("/api/admin/criteriaiq/icons")).status).toBe(403);
    expect((await admin.post("/api/admin/criteriaiq/icons").send({ pairs: [] })).status).toBe(400);
  });

  it("imports CriteriaIQ's solutions and components, and links them so a second import updates", async () => {
    const admin = await configure();
    type View = {
      items: { ref: string; kind: string; family: string; moduleLabel: string | null; match: string | null }[];
    };
    const view = (await admin.get("/api/admin/criteriaiq/import")).body.data as View;
    expect(view.items.map((i) => [i.ref, i.kind, i.moduleLabel, i.match])).toEqual([
      ["component:11:1", "component", "Entra ID", "entraid"],
      ["component:11:2", "component", "SharePoint", null],
      ["solution:12", "solution", null, null],
    ]);

    const res = await admin.post("/api/admin/criteriaiq/import").send({
      items: [
        { ref: "component:11:1", target: "entraid" },
        { ref: "component:11:2", target: "new" },
        { ref: "solution:12", target: "new" },
        { ref: "component:11:9", target: "new" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.data.updated).toEqual([{ ref: "component:11:1", slug: "entraid" }]);
    expect(res.body.data.created).toEqual([
      { ref: "component:11:2", slug: "acme-insight-sharepoint" },
      { ref: "solution:12", slug: "something-else" },
    ]);
    expect(res.body.data.skipped).toEqual([{ ref: "component:11:9", reason: "CriteriaIQ no longer lists it." }]);

    const items = (await admin.get("/api/admin/content/product")).body.data as Record<string, unknown>[];
    const png = `data:image/png;base64,${PNG.toString("base64")}`;
    expect(items.find((p) => p.slug === "acme-insight-sharepoint")).toMatchObject({
      name: "Acme Insight — SharePoint",
      family: "Acme Insight",
      moduleLabel: "SharePoint",
      tagline: "SharePoint permissions",
      image: png,
      status: "draft",
      criteriaiqRef: "component:11:2",
    });
    expect(items.find((p) => p.slug === "something-else")).toMatchObject({
      moduleLabel: null,
      icon: "shield-check",
      iconColor: "#2563eb",
      image: null,
      status: "draft",
    });
    // An existing solution keeps its name and tagline, and takes its solution's picture.
    expect(items.find((p) => p.slug === "entraid")).toMatchObject({
      name: "Acme Insight — Entra ID",
      image: png,
      criteriaiqRef: "component:11:1",
    });

    // Importing again updates the linked solutions instead of adding more.
    const again = await admin.post("/api/admin/criteriaiq/import").send({
      items: [{ ref: "component:11:2", target: "new" }],
    });
    expect(again.body.data.created).toEqual([]);
    expect(again.body.data.updated).toEqual([{ ref: "component:11:2", slug: "acme-insight-sharepoint" }]);
    expect(((await admin.get("/api/admin/criteriaiq/import")).body.data as View).items.map((i) => i.match)).toEqual([
      "entraid",
      "acme-insight-sharepoint",
      "something-else",
    ]);
    // A DemoIQ solution already linked to another item isn't relinked.
    const clash = await admin.post("/api/admin/criteriaiq/import").send({ items: [{ ref: "solution:12", target: "entraid" }] });
    expect(clash.body.data.skipped[0].reason).toMatch(/already linked/);

    const versions = (await admin.get("/api/admin/content/product/entraid/versions")).body.data as { action: string }[];
    expect(versions.map((v) => v.action)).toContain("import-from-criteriaiq");

    const bad = await admin.post("/api/admin/criteriaiq/import").send({
      items: [
        { ref: "component:11:1", target: "auditor" },
        { ref: "component:11:2", target: "auditor" },
      ],
    });
    expect(bad.status).toBe(400);
    expect((await admin.post("/api/admin/criteriaiq/import").send({ items: [{ ref: "nope", target: "new" }] })).status).toBe(400);
    const se = await signIn("se@example.com", "se-password-1234");
    expect((await se.get("/api/admin/criteriaiq/import")).status).toBe(403);
  });
});
