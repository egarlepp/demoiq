/**
 * Logging finished demos to ImpactIQ, against a fake ImpactIQ on localhost that answers like
 * POST /api/v1/activities/log. Needs TEST_DATABASE_URL.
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
import { readSeedFile } from "./content/seed-file";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";

const KEY = "iqk_" + "a".repeat(43);

/** A fake ImpactIQ. `mode` picks the answer; logged activities are kept by externalRef, like the real one. */
async function startFakeImpactIq() {
  const calls: { headers: Record<string, unknown>; body: Record<string, unknown> }[] = [];
  const byRef = new Map<string, string>();
  let mode: "ok" | "unknown_user" | "bad_key" | "slow" = "ok";
  const app = express();
  app.use(express.json());
  const typeCalls: string[] = [];
  app.get("/api/v1/activities/subtypes", (req, res) => {
    typeCalls.push(String(req.query.ownerEmail));
    if (req.headers.authorization !== `Bearer ${KEY}`) return res.status(401).json({ data: null, error: "errors.apikey.invalid", meta: {} });
    if (req.query.ownerEmail === "admin@example.com") return res.status(422).json({ data: null, error: "errors.activity_log.user_not_found", meta: {} });
    res.json({
      data: { version: 1, activityType: req.query.activityType, subtypesEnabled: true, subtypes: [{ id: "1", name: "Executive Demo" }, { id: "2", name: "Technical Demo" }] },
      error: null,
      meta: {},
    });
  });
  app.post("/api/v1/activities/log", async (req, res) => {
    calls.push({ headers: req.headers, body: req.body as Record<string, unknown> });
    if (req.headers.authorization !== `Bearer ${KEY}` || mode === "bad_key") return res.status(401).json({ data: null, error: "errors.apikey.invalid", meta: {} });
    const body = req.body as { externalRef?: string; ownerEmail?: string };
    if (!body.externalRef) return res.status(400).json({ data: null, error: "errors.activity_log.invalid_request", meta: { issues: [] } });
    if (mode === "unknown_user") return res.status(422).json({ data: null, error: "errors.activity_log.user_not_found", meta: {} });
    if (mode === "slow") await new Promise((r) => setTimeout(r, 300));
    const prior = byRef.get(body.externalRef);
    const id = prior ?? `act-${byRef.size + 1}`;
    byRef.set(body.externalRef, id);
    res.status(prior ? 200 : 201).json({
      data: { version: 1, activityId: id, status: "draft", deduped: Boolean(prior), url: `https://impactiq.test/?openActivityId=${id}` },
      error: null,
      meta: {},
    });
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    calls,
    typeCalls,
    byRef,
    setMode: (m: typeof mode) => {
      mode = m;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ImpactIQ demo logging", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "44".repeat(32),
  });
  let db: Db;
  let closeDb: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let iq: Awaited<ReturnType<typeof startFakeImpactIq>>;
  let slug = "";

  beforeAll(async () => {
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    closeDb = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
    await createFirstAdmin(db, { email: "admin@example.com", password: "admin-password-123" });
    await importSeed(db, await readSeedFile(), null);
    iq = await startFakeImpactIq();
    app = createApp({ db, pool: created.pool, env });
    const admin = await signIn("admin@example.com", "admin-password-123");
    await admin.post("/api/admin/users").send({ email: "SE@Example.com", displayName: "SE", role: "se", password: "se-password-1234" });
    slug = ((await admin.get("/api/content/catalog")).body.data as { products: { slug: string }[] }).products[0]!.slug;
  });

  afterAll(async () => {
    await iq?.close();
    await closeDb?.();
  });

  beforeEach(() => {
    iq.calls.length = 0;
    iq.setMode("ok");
  });

  async function signIn(email: string, password: string) {
    const agent = request.agent(app);
    expect((await agent.post("/api/auth/login").send({ email, password })).status).toBe(200);
    return agent;
  }

  async function finishDemo(agent: request.Agent) {
    const demo = (await agent.post("/api/demos").send({ productSlug: slug, prospectName: "Acme", personaSlugs: ["ciso"] })).body.data;
    await agent.patch(`/api/demos/${demo.id}`).send({ started: true });
    const done = await agent.post(`/api/demos/${demo.id}/complete`).send({ resonated: ["Risk"], nextStep: "POC or trial", wrapUpNotes: "Call Tuesday" });
    expect(done.status).toBe(200);
    return done.body.data as { id: string; impactiqStatus: string | null };
  }

  async function settled(agent: request.Agent, id: string) {
    for (let i = 0; i < 50; i++) {
      const d = (await agent.get(`/api/demos/${id}`)).body.data;
      if (d.impactiqStatus !== "pending") return d;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("still pending");
  }

  it("does nothing until ImpactIQ is set up, and checks the key", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    expect((await finishDemo(se)).impactiqStatus).toBeNull();
    expect(iq.calls).toHaveLength(0);

    const admin = await signIn("admin@example.com", "admin-password-123");
    expect((await admin.post("/api/admin/impactiq/test")).body.data.ok).toBe(false);
    expect((await admin.put("/api/admin/settings/impactiq.apiKey").send({ value: "not-a-key" })).status).toBe(400);
    for (const [key, value] of Object.entries({ "impactiq.baseUrl": iq.url, "impactiq.apiKey": KEY })) {
      expect((await admin.put(`/api/admin/settings/${key}`).send({ value })).status).toBe(200);
    }
    const test = await admin.post("/api/admin/impactiq/test");
    expect(test.body.data).toMatchObject({ ok: true, activityType: "Demo" });
    expect(iq.byRef.size).toBe(0); // the test logs nothing
    iq.setMode("bad_key");
    expect((await admin.post("/api/admin/impactiq/test")).body.data.message).toContain("refused the API key");
    expect((await se.post("/api/admin/impactiq/test")).status).toBe(403);
  });

  it("logs a finished demo as a draft for the presenter, once", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    iq.setMode("slow");
    const done = await finishDemo(se);
    expect(done.impactiqStatus).toBe("pending");
    const after = await settled(se, done.id);
    expect(after).toMatchObject({ impactiqStatus: "logged", impactiqActivityId: expect.stringMatching(/^act-/), impactiqError: null });
    expect(after.impactiqUrl).toContain("openActivityId=");

    const call = iq.calls[0]!;
    expect(call.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call.body).toMatchObject({ ownerEmail: "se@example.com", activityType: "Demo", externalRef: `demoiq:demo:${done.id}` });
    expect(String(call.body.title)).toMatch(/^Demo: .+ for Acme$/);
    expect(String(call.body.notes)).toContain("Next step agreed: POC or trial");
    expect(Date.parse(String(call.body.endDatetime))).toBeGreaterThan(Date.parse(String(call.body.startDatetime)));

    // Sending again returns the same ImpactIQ activity.
    const again = await se.post(`/api/demos/${done.id}/impactiq`);
    expect(again.body.data.impactiqActivityId).toBe(after.impactiqActivityId);
    expect(iq.byRef.size).toBeGreaterThan(0);
    expect([...iq.byRef.values()].filter((v) => v === after.impactiqActivityId)).toHaveLength(1);
  });

  it("saves a failure with a readable reason, and the retry fixes it", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    iq.setMode("unknown_user");
    const done = await finishDemo(se);
    const failed = await settled(se, done.id);
    expect(failed).toMatchObject({ impactiqStatus: "failed", impactiqError: "ImpactIQ has no user with the email se@example.com." });

    iq.setMode("ok");
    const retried = await se.post(`/api/demos/${done.id}/impactiq`);
    expect(retried.body.data).toMatchObject({ impactiqStatus: "logged", impactiqError: null });

    const other = (await se.post("/api/demos").send({ productSlug: slug })).body.data;
    expect((await se.post(`/api/demos/${other.id}/impactiq`)).status).toBe(409);
  });

  it("offers the presenter's ImpactIQ demo types and logs the one picked as the Subtype", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    const types = (await se.get("/api/demos/demo-types")).body.data;
    expect(types).toEqual({ source: "impactiq", types: ["Executive Demo", "Technical Demo"], note: null });
    expect(iq.typeCalls.at(-1)).toBe("se@example.com");
    // Cached: a second look doesn't ask ImpactIQ again.
    const before = iq.typeCalls.length;
    await se.get("/api/demos/demo-types");
    expect(iq.typeCalls.length).toBe(before);

    const admin = await signIn("admin@example.com", "admin-password-123");
    const missing = (await admin.get("/api/demos/demo-types")).body.data;
    expect(missing).toMatchObject({ source: "impactiq", types: [] });
    expect(missing.note).toContain("no user with the email");

    const demo = (await se.post("/api/demos").send({ productSlug: slug, demoType: "Technical Demo" })).body.data;
    expect(demo.demoType).toBe("Technical Demo");
    await se.patch(`/api/demos/${demo.id}`).send({ started: true });
    await se.post(`/api/demos/${demo.id}/complete`).send({ resonated: [], nextStep: null, wrapUpNotes: "" });
    await settled(se, demo.id);
    const sent = iq.calls.find((c) => c.body.externalRef === `demoiq:demo:${demo.id}`)!.body;
    expect(sent.subtype).toBe("Technical Demo");
    expect(String(sent.notes)).toContain("Demo type: Technical Demo");
  });
});
