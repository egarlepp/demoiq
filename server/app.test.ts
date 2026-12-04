/**
 * End-to-end API tests against a real Postgres. Set TEST_DATABASE_URL to a disposable
 * database (its public schema is dropped and recreated). CI provides one; locally:
 *   TEST_DATABASE_URL=postgres://demoiq:demoiq@localhost:5432/demoiq_test npm test
 */
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settings } from "@shared/schema";
import { createApp } from "./app";
import { SetupGate } from "./first-admin";
import { importSeed } from "./content/import";
import { readTestContent } from "./test-fixtures/content";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

const url = process.env.TEST_DATABASE_URL;

const SETUP_CODE = "ABCD-EFGH-JKLM-NPQR";

describe.skipIf(!url)("DemoIQ API", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "11".repeat(32),
  });
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    close = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
    app = createApp({ db, pool: created.pool, env, setup: new SetupGate(SETUP_CODE) });
  });

  afterAll(async () => {
    await close?.();
  });

  const signIn = async (email: string, password: string) => {
    const agent = await csrfAgent(app);
    const res = await agent.post("/api/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    await withCsrf(agent);
    return agent;
  };

  it("creates the first admin on the setup screen, then closes setup", async () => {
    expect((await request(app).get("/api/setup/status")).body.data).toEqual({ needsSetup: true });
    const form = { displayName: "First Admin", email: "Admin@Example.com", password: "admin-password-123" };

    const wrong = await (await csrfAgent(app)).post("/api/setup").send({ ...form, token: "AAAA-BBBB-CCCC-DDDD" });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe("bad_setup_code");
    expect((await (await csrfAgent(app)).post("/api/setup").send({ ...form, token: SETUP_CODE, password: "short" })).status).toBe(400);

    // The code is accepted without dashes and in lower case; the new admin is signed in straight away.
    const agent = await csrfAgent(app);
    const done = await agent.post("/api/setup").send({ ...form, token: "abcdefghjklmnpqr" });
    expect(done.status).toBe(201);
    expect(done.body.data).toMatchObject({ email: "admin@example.com", role: "admin", displayName: "First Admin" });
    expect((await agent.get("/api/auth/me")).body.data).toMatchObject({ email: "admin@example.com" });

    const again = await (await csrfAgent(app)).post("/api/setup").send({ ...form, email: "late@example.com", token: SETUP_CODE });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("already_set_up");
    expect((await request(app).get("/api/setup/status")).body.data).toEqual({ needsSetup: false });
  });

  it("imports the starter content once, and a re-run adds nothing", async () => {
    const seed = await readTestContent();
    const first = await importSeed(db, seed, null);
    expect(first.products).toBe(seed.products.length);
    expect(first.steps).toBe(seed.products.reduce((n, p) => n + p.steps.length, 0));
    expect(first.kb).toBe(seed.kb.length);
    const second = await importSeed(db, seed, null);
    expect(Object.values(second).every((n) => n === 0)).toBe(true);
  });

  it("reports health without signing in", async () => {
    expect((await request(app).get("/api/health")).body).toEqual({ data: { status: "ok" }, error: null });
  });

  it("refuses content to anonymous callers", async () => {
    const res = await request(app).get("/api/content/catalog");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthenticated");
  });

  it("rejects bad credentials with one generic error", async () => {
    const wrong = await (await csrfAgent(app)).post("/api/auth/login").send({ email: "admin@example.com", password: "nope-nope-nope" });
    const unknown = await (await csrfAgent(app)).post("/api/auth/login").send({ email: "ghost@example.com", password: "nope-nope-nope" });
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    const malformed = await (await csrfAgent(app)).post("/api/auth/login").send({ email: "not-an-email" });
    expect(malformed.status).toBe(400);
  });

  it("serves the catalog and a product package to a signed-in user", async () => {
    const admin = await signIn("  ADMIN@example.com ", "admin-password-123");
    const catalog = await admin.get("/api/content/catalog");
    expect(catalog.body.data.products.length).toBeGreaterThan(0);
    const slug = catalog.body.data.products[0].slug as string;
    const pkg = await admin.get(`/api/content/products/${slug}`);
    expect(pkg.status).toBe(200);
    expect(pkg.body.data.steps.map((s: { position: number }) => s.position)).toEqual(
      [...pkg.body.data.steps.keys()],
    );
    expect((await admin.get("/api/content/products/does-not-exist")).status).toBe(404);
    expect((await admin.get("/api/content/products/Bad Slug")).status).toBe(400);
  });

  it("stores secrets encrypted and never returns them", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const res = await admin.put("/api/admin/settings/ai.apiKey").send({ value: "sk-test-secret-value" });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ key: "ai.apiKey", configured: true, value: null });
    expect(JSON.stringify((await admin.get("/api/admin/settings")).body)).not.toContain("sk-test-secret-value");
    const [row] = await db.select().from(settings);
    expect(row?.secret?.startsWith("v1:")).toBe(true);
    expect(row?.secret).not.toContain("sk-test-secret-value");

    expect((await admin.put("/api/admin/settings/criteriaiq.baseUrl").send({ value: "http://criteriaiq.example.com" })).status).toBe(400);
    expect((await admin.put("/api/admin/settings/not.a.setting").send({ value: "x" })).status).toBe(404);
    const cleared = await admin.put("/api/admin/settings/ai.apiKey").send({ value: null });
    expect(cleared.body.data.configured).toBe(false);
  });

  it("enforces roles and applies role changes immediately", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const created = await admin
      .post("/api/admin/users")
      .send({ email: "Rep@Example.com", displayName: "Rep", role: "rep", password: "rep-password-123" });
    expect(created.status).toBe(201);
    expect(created.body.data.email).toBe("rep@example.com");
    expect(created.body.data).not.toHaveProperty("passwordHash");
    expect((await admin.post("/api/admin/users").send({ email: "rep@example.com", displayName: "Dup", role: "rep", password: "rep-password-123" })).status).toBe(409);

    const rep = await signIn("rep@example.com", "rep-password-123");
    expect((await rep.get("/api/content/catalog")).status).toBe(200);
    expect((await rep.get("/api/admin/users")).status).toBe(403);

    await admin.patch(`/api/admin/users/${created.body.data.id}`).send({ role: "admin" });
    expect((await rep.get("/api/admin/users")).status).toBe(200);

    await admin.patch(`/api/admin/users/${created.body.data.id}`).send({ disabled: true });
    expect((await rep.get("/api/content/catalog")).status).toBe(401);
  });

  it("never leaves the install without an active admin", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const me = (await admin.get("/api/auth/me")).body.data as { id: string };
    const res = await admin.patch(`/api/admin/users/${me.id}`).send({ role: "rep" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("last_admin");
  });

  it("records an audit trail", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const actions = ((await admin.get("/api/admin/audit?limit=500")).body.data as { action: string }[]).map((a) => a.action);
    for (const expected of ["user.setup_admin", "content.import", "auth.login_failed", "auth.login", "setting.update", "user.create", "user.update"]) {
      expect(actions).toContain(expected);
    }
  });

  describe("demos", () => {
    const productOf = async (agent: ReturnType<typeof request.agent>) => {
      const catalog = (await agent.get("/api/content/catalog")).body.data as { products: { slug: string }[]; pains: { slug: string; productSlugs: string[] }[]; personas: { slug: string; group: string }[] };
      const slug = catalog.products[0]!.slug;
      const pkg = (await agent.get(`/api/content/products/${slug}`)).body.data as { steps: { id: string }[]; discovery: { id: string; options: { label: string }[] }[] };
      return { catalog, slug, pkg };
    };

    it("exposes the starter taxonomy in the catalog", async () => {
      const admin = await signIn("admin@example.com", "admin-password-123");
      const { catalog } = await productOf(admin);
      expect(catalog.personas.find((p) => p.slug === "ciso")?.group).toBe("Security");
      expect(catalog.pains.find((p) => p.slug === "dlp")?.productSlugs).toContain("endpoint");
    });

    it("runs a demo from setup to wrap-up", async () => {
      const se = await (async () => {
        const admin = await signIn("admin@example.com", "admin-password-123");
        await admin.post("/api/admin/users").send({ email: "se@example.com", displayName: "SE", role: "se", password: "se-password-1234" });
        return signIn("se@example.com", "se-password-1234");
      })();
      const { slug, pkg } = await productOf(se);

      const created = await se.post("/api/demos").send({ productSlug: slug, prospectName: "Acme", painSlug: "visibility", personaSlugs: ["ciso", "ciso", "cfo-missing"] });
      expect(created.status).toBe(400);
      expect(created.body.error.code).toBe("unknown_persona");

      const demo = (await se.post("/api/demos").send({ productSlug: slug, prospectName: "Acme", painSlug: "visibility", personaSlugs: ["ciso", "ciso"] })).body.data;
      expect(demo.personaSlugs).toEqual(["ciso"]);
      expect(demo.startedAt).toBeNull();

      const q = pkg.discovery[0]!;
      const [s1, s2] = pkg.steps;
      const patched = await se.patch(`/api/demos/${demo.id}`).send({
        discoveryAnswers: { [q.id]: q.options[0]!.label },
        started: true,
        currentStepIndex: 1,
        stepSeconds: { [s1!.id]: 95 },
        skippedStepIds: [s2!.id, s2!.id],
        stepNotes: { [s1!.id]: "Liked the dashboard" },
        competitorsMentioned: ["Varonis"],
      });
      expect(patched.status).toBe(200);
      expect(patched.body.data.startedAt).not.toBeNull();
      expect(patched.body.data.skippedStepIds).toEqual([s2!.id]);

      // Rescue queries append, newest kept.
      await se.patch(`/api/demos/${demo.id}`).send({ rescueQuery: { question: "Does it do X?", kbEntryId: null } });
      const two = await se.patch(`/api/demos/${demo.id}`).send({ rescueQuery: { question: "And Y?", kbEntryId: null } });
      expect(two.body.data.rescueQueries.map((r: { question: string }) => r.question)).toEqual(["Does it do X?", "And Y?"]);

      // Ids from another product are refused.
      const otherSlug = (await se.get("/api/content/catalog")).body.data.products[1].slug as string;
      const otherStep = (await se.get(`/api/content/products/${otherSlug}`)).body.data.steps[0].id as string;
      expect((await se.patch(`/api/demos/${demo.id}`).send({ stepSeconds: { [otherStep]: 5 } })).body.error.code).toBe("unknown_step");

      // Someone else's demo is invisible; an admin can read it but not change it.
      const admin = await signIn("admin@example.com", "admin-password-123");
      expect((await admin.get(`/api/demos/${demo.id}`)).status).toBe(200);
      expect((await admin.patch(`/api/demos/${demo.id}`).send({ prospectName: "Hijack" })).status).toBe(403);
      expect((await admin.get("/api/demos")).body.data.some((d: { id: string }) => d.id === demo.id)).toBe(false);

      const done = await se.post(`/api/demos/${demo.id}/complete`).send({ resonated: ["Risk"], nextStep: "POC or trial", wrapUpNotes: "Call Tuesday" });
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({ status: "completed", nextStep: "POC or trial" });
      expect(done.body.data.endedAt).not.toBeNull();

      expect((await se.patch(`/api/demos/${demo.id}`).send({ prospectName: "Late" })).status).toBe(409);
      expect((await se.post(`/api/demos/${demo.id}/complete`).send({})).status).toBe(409);
      expect((await se.post("/api/demos/" + demo.id + "/complete").send({ nextStep: "Lunch" })).status).toBe(409);

      const mine = (await se.get("/api/demos")).body.data;
      expect(mine[0]).toMatchObject({ id: demo.id, status: "completed", prospectName: "Acme" });
    });

    it("validates wrap-up input and lets a presenter abandon a demo", async () => {
      const se = await signIn("se@example.com", "se-password-1234");
      const { slug } = await productOf(se);
      const demo = (await se.post("/api/demos").send({ productSlug: slug })).body.data;
      expect((await se.post(`/api/demos/${demo.id}/complete`).send({ nextStep: "Lunch" })).status).toBe(400);
      expect((await se.patch(`/api/demos/${demo.id}`).send({})).status).toBe(400);
      expect((await se.get("/api/demos/not-a-uuid")).status).toBe(400);
      const abandoned = await se.post(`/api/demos/${demo.id}/abandon`);
      expect(abandoned.body.data.status).toBe("abandoned");
    });
  });

  describe("admin console", () => {
    it("reports usage from finished demos", async () => {
      const admin = await signIn("admin@example.com", "admin-password-123");
      const report = (await admin.get("/api/admin/insights?days=30")).body.data;
      expect(report.totals).toMatchObject({ started: 2, completed: 1, abandoned: 1, inProgress: 0, completionRate: 0.5 });
      expect(report.skippedSteps).toHaveLength(1);
      expect(report.skippedSteps[0]).toMatchObject({ skipped: 1, demos: 2 });
      expect(report.unanswered.map((u: { question: string }) => u.question).sort()).toEqual(["And Y?", "Does it do X?"]);
      expect(report.nextSteps).toEqual([{ nextStep: "POC or trial", count: 1 }]);
      expect(report.presenters[0]).toMatchObject({ email: "se@example.com", started: 2, completed: 1 });
      expect((await admin.get("/api/admin/insights?days=0")).status).toBe(400);

      const se = await signIn("se@example.com", "se-password-1234");
      expect((await se.get("/api/admin/insights")).status).toBe(403);
      expect((await se.get("/api/admin/content/kb")).status).toBe(403);
    });

    it("creates drafts that only admins see, then publishes them", async () => {
      const admin = await signIn("admin@example.com", "admin-password-123");
      const se = await signIn("se@example.com", "se-password-1234");
      const slug = (await admin.get("/api/admin/content/product")).body.data[0].slug as string;

      const bad = await admin.post("/api/admin/content/discovery").send({ productSlug: slug, question: "Only one answer?", options: [{ label: "Yes" }] });
      expect(bad.status).toBe(400);
      expect((await admin.post("/api/admin/content/discovery").send({ productSlug: "nope", question: "Q?", options: [{ label: "A" }, { label: "B" }] })).body.error.code).toBe("unknown_product");
      expect((await admin.post("/api/admin/content/widget").send({})).status).toBe(404);

      const created = await admin.post("/api/admin/content/discovery").send({
        productSlug: slug,
        question: "How many file servers do you run?",
        options: [{ label: "Under 10", impactType: "ok" }, { label: "10 or more", impactType: "warn", impactText: "Show scale" }],
      });
      expect(created.status).toBe(201);
      const item = created.body.data;
      expect(item.status).toBe("draft");

      const forSe = (await se.get(`/api/content/products/${slug}`)).body.data.discovery as { id: string }[];
      expect(forSe.some((q) => q.id === item.id)).toBe(false);
      const forAdmin = (await admin.get(`/api/content/products/${slug}`)).body.data.discovery as { id: string }[];
      expect(forAdmin.at(-1)?.id).toBe(item.id);

      expect((await admin.post(`/api/admin/content/discovery/${item.id}/status`).send({ status: "published" })).body.data.status).toBe("published");
      const nowSe = (await se.get(`/api/content/products/${slug}`)).body.data.discovery as { id: string }[];
      expect(nowSe.some((q) => q.id === item.id)).toBe(true);
    });

    it("edits with history, restores an old version, and keeps keys fixed", async () => {
      const admin = await signIn("admin@example.com", "admin-password-123");
      const created = (
        await admin.post("/api/admin/content/kb").send({ question: "Is it agentless?", answer: "Mostly.", keywords: ["agent"], status: "published" })
      ).body.data;
      const edited = await admin.put(`/api/admin/content/kb/${created.id}`).send({ question: "Is it agentless?", answer: "Yes for AD; file servers use a light agent.", keywords: ["agent", "agentless"], markReviewed: true });
      expect(edited.status).toBe(200);
      expect(edited.body.data.reviewedAt).not.toBeNull();

      const retired = await admin.post(`/api/admin/content/kb/${created.id}/status`).send({ status: "retired" });
      expect(retired.body.data.status).toBe("retired");

      const versions = (await admin.get(`/api/admin/content/kb/${created.id}/versions`)).body.data as { version: number; action: string }[];
      expect(versions.map((v) => v.action)).toEqual(["retired", "update", "create"]);

      const restored = (await admin.post(`/api/admin/content/kb/${created.id}/versions/1/restore`)).body.data;
      expect(restored).toMatchObject({ answer: "Mostly.", keywords: ["agent"], status: "retired" });
      expect((await admin.post(`/api/admin/content/kb/${created.id}/versions/99/restore`)).status).toBe(404);

      const dup = await admin.post("/api/admin/content/kb").send({ question: "Is it agentless?", answer: "Again" });
      expect(dup.status).toBe(409);

      const persona = (await admin.get("/api/admin/content/persona")).body.data[0];
      const renamed = await admin.put(`/api/admin/content/persona/${persona.slug}`).send({ slug: "something-else", label: "X", groupLabel: "Y" });
      expect(renamed.body.error.code).toBe("immutable_field");
      const taken = await admin.post("/api/admin/content/persona").send({ slug: persona.slug, label: "Dup" });
      expect(taken.body.error.code).toBe("slug_taken");

      const audit = (await admin.get("/api/admin/audit")).body.data as { action: string }[];
      expect(audit.some((a) => a.action === "content.restore")).toBe(true);

      // Starter content keeps its original as version 1, so the first edit can be undone.
      const objection = (await admin.get("/api/admin/content/objection")).body.data[0];
      await admin.put(`/api/admin/content/objection/${objection.id}`).send({ productSlug: objection.productSlug, question: objection.question, answer: "Changed" });
      const history = (await admin.get(`/api/admin/content/objection/${objection.id}/versions`)).body.data as { action: string }[];
      expect(history.map((v) => v.action)).toEqual(["update", "original"]);
      const back = (await admin.post(`/api/admin/content/objection/${objection.id}/versions/1/restore`)).body.data;
      expect(back.answer).toBe(objection.answer);
    });

    it("reorders a product's steps and refuses a partial list", async () => {
      const admin = await signIn("admin@example.com", "admin-password-123");
      const slug = (await admin.get("/api/admin/content/product")).body.data[0].slug as string;
      const steps = (await admin.get(`/api/admin/content/step?product=${slug}`)).body.data as { id: string }[];
      const reversed = steps.map((s) => s.id).reverse();
      expect((await admin.post("/api/admin/content/step/reorder").send({ productSlug: slug, ids: reversed.slice(1) })).body.error.code).toBe("ids_mismatch");
      expect((await admin.post("/api/admin/content/step/reorder").send({ ids: reversed })).body.error.code).toBe("product_required");
      expect((await admin.post("/api/admin/content/kb/reorder").send({ ids: ["x"] })).body.error.code).toBe("not_orderable");
      expect((await admin.post("/api/admin/content/step/reorder").send({ productSlug: slug, ids: reversed })).status).toBe(200);
      const after = (await admin.get(`/api/admin/content/step?product=${slug}`)).body.data as { id: string; position: number }[];
      expect(after.map((s) => s.id)).toEqual(reversed);
      expect(after.map((s) => s.position)).toEqual([...after.keys()]);
    });
  });

  it("refuses state-changing calls without the session's CSRF token, even when signed in", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    // The same signed-in browser, with the token blanked out or forged.
    const noToken = await admin.post("/api/auth/logout").set("X-CSRF-Token", "");
    expect(noToken.status).toBe(403);
    expect(noToken.body.error.code).toBe("csrf_invalid");
    expect((await admin.post("/api/admin/users").set("X-CSRF-Token", "AAAA.BBBB").send({})).status).toBe(403);
    // The session is untouched by the refused calls.
    expect((await admin.get("/api/auth/me")).body.data).toMatchObject({ email: "admin@example.com" });
  });

  it("signs out", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    await admin.post("/api/auth/logout");
    expect((await admin.get("/api/auth/me")).body.data).toBeNull();
  });
});
