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
import { bootstrapAdmin } from "./bootstrap";
import { importSeed } from "./content/import";
import { readSeedFile } from "./content/seed-file";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("DemoIQ API", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "11".repeat(32),
    BOOTSTRAP_ADMIN_EMAIL: "Admin@Example.com",
    BOOTSTRAP_ADMIN_PASSWORD: "admin-password-123",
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
    expect(await bootstrapAdmin(db, env)).toBe("created");
    expect(await bootstrapAdmin(db, env)).toBe("skipped");
    app = createApp({ db, pool: created.pool, env });
  });

  afterAll(async () => {
    await close?.();
  });

  const signIn = async (email: string, password: string) => {
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/login").send({ email, password });
    expect(res.status).toBe(200);
    return agent;
  };

  it("imports the starter content once, and a re-run adds nothing", async () => {
    const seed = await readSeedFile();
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
    const wrong = await request(app).post("/api/auth/login").send({ email: "admin@example.com", password: "nope-nope-nope" });
    const unknown = await request(app).post("/api/auth/login").send({ email: "ghost@example.com", password: "nope-nope-nope" });
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    const malformed = await request(app).post("/api/auth/login").send({ email: "not-an-email" });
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

    expect((await admin.put("/api/admin/settings/impactiq.baseUrl").send({ value: "http://impactiq.example.com" })).status).toBe(400);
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
    for (const expected of ["user.bootstrap_admin", "content.import", "auth.login_failed", "auth.login", "setting.update", "user.create", "user.update"]) {
      expect(actions).toContain(expected);
    }
  });

  it("signs out", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    await admin.post("/api/auth/logout");
    expect((await admin.get("/api/auth/me")).body.data).toBeNull();
  });
});
