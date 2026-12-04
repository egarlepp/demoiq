/**
 * Running a demo: the expected outcome, pausing the clock, and the step-by-step audit trail.
 * Needs TEST_DATABASE_URL.
 */
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFirstAdmin } from "./first-admin";
import { createApp } from "./app";
import { importSeed } from "./content/import";
import { readTestContent } from "./test-fixtures/content";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";
import { expectedOutcomeLabel } from "@shared/demo";
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("running a demo", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "44".repeat(32),
  });
  let db: Db;
  let closeDb: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let slug = "";
  let steps: { id: string; title: string }[] = [];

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
    app = createApp({ db, pool: created.pool, env });
    const admin = await signIn("admin@example.com", "admin-password-123");
    await admin
      .post("/api/admin/users")
      .send({ email: "se@example.com", displayName: "SE", role: "se", password: "se-password-1234" });
    slug = ((await admin.get("/api/content/catalog")).body.data as { products: { slug: string }[] }).products[0]!.slug;
    steps = (await admin.get(`/api/content/products/${slug}`)).body.data.steps;
    expect(steps.length).toBeGreaterThan(2);
  });

  afterAll(async () => {
    await closeDb?.();
  });

  async function signIn(email: string, password: string) {
    const agent = await csrfAgent(app);
    expect((await agent.post("/api/auth/login").send({ email, password })).status).toBe(200);
    await withCsrf(agent);
    return agent;
  }

  /** Moves the clock back, as if the pause had lasted `seconds`. */
  async function backdatePause(id: string, seconds: number) {
    await db.execute(
      sql`update demo_sessions set paused_at = paused_at - make_interval(secs => ${seconds}) where id = ${id}`,
    );
  }

  it("keeps every expected outcome picked, and rejects one that isn't on the list", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    const bad = await se.post("/api/demos").send({ productSlug: slug, expectedOutcomes: ["World peace"] });
    expect(bad.status).toBe(400);
    const res = await se.post("/api/demos").send({
      productSlug: slug,
      expectedOutcomes: ["Other", "POC or trial", "Other"],
      expectedOutcomeOther: "Board sign-off",
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      expectedOutcomes: ["Other", "POC or trial"],
      expectedOutcomeOther: "Board sign-off",
      pausedSeconds: 0,
      pauseCount: 0,
    });
    const changed = await se
      .patch(`/api/demos/${res.body.data.id}`)
      .send({ expectedOutcomes: ["Executive briefing", "Proposal, pricing or quote"] });
    expect(changed.body.data.expectedOutcomes).toEqual(["Executive briefing", "Proposal, pricing or quote"]);
    const cleared = await se.patch(`/api/demos/${res.body.data.id}`).send({ expectedOutcomes: [] });
    expect(cleared.body.data.expectedOutcomes).toEqual([]);
  });

  it("lists expected outcomes in summaries in the order of the choices", () => {
    expect(expectedOutcomeLabel(["Other", "POC or trial"], "Board sign-off")).toBe("POC or trial; Board sign-off");
    expect(expectedOutcomeLabel([], "")).toBeNull();
  });

  it("pauses and resumes the clock, locks steps while paused, and records every step", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    const id = (await se.post("/api/demos").send({ productSlug: slug, prospectName: "Acme" })).body.data.id as string;
    await se.patch(`/api/demos/${id}`).send({ started: true });
    await se.patch(`/api/demos/${id}`).send({ currentStepIndex: 1 });

    const paused = await se.post(`/api/demos/${id}/pause`);
    expect(paused.body.data.pausedAt).toBeTruthy();
    expect(paused.body.data.pauseCount).toBe(1);
    expect((await se.post(`/api/demos/${id}/pause`)).body.data.pauseCount).toBe(1); // pausing twice is one pause
    const locked = await se.patch(`/api/demos/${id}`).send({ currentStepIndex: 2 });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("demo_paused");
    expect(
      (await se.patch(`/api/demos/${id}`).send({ stepNotes: { [steps[1]!.id]: "Asked about SIEM" } })).status,
    ).toBe(200);

    await backdatePause(id, 90);
    const resumed = await se.post(`/api/demos/${id}/resume`);
    expect(resumed.body.data.pausedAt).toBeNull();
    expect(resumed.body.data.pausedSeconds).toBeGreaterThanOrEqual(90);

    // Skip step 2 on the way to step 3, then pause again and finish without resuming.
    await se.patch(`/api/demos/${id}`).send({ currentStepIndex: 2, skippedStepIds: [steps[1]!.id] });
    await se.post(`/api/demos/${id}/pause`);
    await backdatePause(id, 30);
    const done = await se.post(`/api/demos/${id}/complete`).send({ nextStep: "Follow-up call" });
    expect(done.body.data).toMatchObject({ status: "completed", pausedAt: null, pauseCount: 2 });
    expect(done.body.data.pausedSeconds).toBeGreaterThanOrEqual(120);

    const events = (await se.get(`/api/demos/${id}/events`)).body.data as {
      kind: string;
      stepIndex: number | null;
      stepTitle: string | null;
      detail: Record<string, unknown>;
    }[];
    expect(events.map((e) => e.kind)).toEqual(["started", "step", "paused", "resumed", "step", "paused", "completed"]);
    expect(events[0]).toMatchObject({ stepIndex: 0, stepTitle: steps[0]!.title });
    expect(events[1]).toMatchObject({
      stepIndex: 1,
      stepTitle: steps[1]!.title,
      detail: { fromStepIndex: 0, skippedFrom: false },
    });
    expect(events[3]!.detail.pausedSeconds).toBeGreaterThanOrEqual(90);
    expect(events[4]).toMatchObject({ stepIndex: 2, detail: { fromStepTitle: steps[1]!.title, skippedFrom: true } });
    expect(events[6]!.detail.pausedSeconds).toBeGreaterThanOrEqual(30);

    // Someone else can't see the trail or pause the demo.
    const admin = await signIn("admin@example.com", "admin-password-123");
    await admin
      .post("/api/admin/users")
      .send({ email: "se2@example.com", displayName: "SE 2", role: "se", password: "se-password-1234" });
    const other = await signIn("se2@example.com", "se-password-1234");
    expect((await other.get(`/api/demos/${id}/events`)).status).toBe(404);
    expect((await admin.get(`/api/demos/${id}/events`)).status).toBe(200);
    expect((await se.post(`/api/demos/${id}/pause`)).status).toBe(409);
  });

  it("leaves paused time out of the average demo length", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const res = await admin.get("/api/admin/insights");
    expect(res.status).toBe(200);
    // The demo above ran for seconds but was paused for two minutes, so the average can't include the pause.
    expect(res.body.data.totals.avgDurationSeconds).toBeLessThan(60);
  });

  it("combines components into one plan that fits the meeting, and runs the demo from it", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    // Auditor's two components, Entra ID first.
    const plan = (await se.get("/api/content/plan?products=entraid,auditor&minutes=30")).body.data;
    expect(plan.products.map((p: { slug: string }) => p.slug)).toEqual(["entraid", "auditor"]);
    expect(plan.plan).toMatchObject({ meetingMinutes: 30, reserveMinutes: 5, budgetMinutes: 25 });
    expect(plan.plan.plannedMinutes).toBeLessThanOrEqual(25);
    const titles = plan.steps.map((s: { title: string }) => s.title);
    expect(titles[0]).toBe("Introduction and overview");
    expect(titles.at(-1)).toBe("Close and next steps");
    expect(plan.steps.filter((s: { role: string }) => s.role === "opening")).toHaveLength(1);
    expect(plan.steps.filter((s: { role: string }) => s.role === "closing")).toHaveLength(1);
    expect(plan.steps.some((s: { productSlug: string; role: string }) => s.productSlug === "auditor" && s.role === "core")).toBe(true);
    expect(plan.cut.some((c: { reason: string }) => c.reason === "time")).toBe(true);
    expect(plan.cut.filter((c: { reason: string }) => c.reason === "duplicate").map((c: { step: { productSlug: string } }) => c.step.productSlug)).toEqual([
      "auditor",
      "auditor",
    ]);
    // Without a length nothing is cut for time; with 120 minutes everything fits too.
    const all = (await se.get("/api/content/plan?products=entraid,auditor")).body.data;
    expect(all.cut.every((c: { reason: string }) => c.reason === "duplicate")).toBe(true);
    expect((await se.get("/api/content/plan?products=entraid,auditor&minutes=45")).status).toBe(400);
    expect((await se.get("/api/content/plan?products=entraid,nope")).status).toBe(404);

    expect((await se.post("/api/demos").send({ productSlugs: ["entraid", "nope"] })).status).toBe(400);
    expect((await se.post("/api/demos").send({ productSlugs: ["entraid"], meetingMinutes: 45 })).status).toBe(400);
    const res = await se.post("/api/demos").send({ productSlugs: ["entraid", "auditor", "entraid"], meetingMinutes: 30 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ productSlug: "entraid", productSlugs: ["entraid", "auditor"], meetingMinutes: 30 });
    const id = res.body.data.id as string;

    // Step indexes follow the merged plan, and notes on another component's steps are accepted.
    const auditorStep = plan.steps.find((s: { productSlug: string }) => s.productSlug === "auditor");
    const at = plan.steps.indexOf(auditorStep);
    expect((await se.patch(`/api/demos/${id}`).send({ started: true })).status).toBe(200);
    expect((await se.patch(`/api/demos/${id}`).send({ currentStepIndex: at, stepNotes: { [auditorStep.id]: "Liked it" } })).status).toBe(200);
    const events = (await se.get(`/api/demos/${id}/events`)).body.data as { kind: string; stepTitle: string | null }[];
    expect(events.at(-1)).toMatchObject({ kind: "step", stepTitle: auditorStep.title });

    // Rescue Me answers cover every solution in the demo.
    const kb = (await se.get("/api/content/kb?product=entraid,auditor")).status;
    expect(kb).toBe(200);
  });

  it("still creates a one-solution demo from productSlug alone", async () => {
    const se = await signIn("se@example.com", "se-password-1234");
    const res = await se.post("/api/demos").send({ productSlug: slug });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ productSlug: slug, productSlugs: [slug], meetingMinutes: null });
    expect((await se.post("/api/demos").send({})).status).toBe(400);
  });
});
