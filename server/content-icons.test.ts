/**
 * Icons and images on products and steps: admin validation, and that the demo screens get them.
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
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("content icons", () => {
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

  const PNG =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  async function productBody(admin: Awaited<ReturnType<typeof signIn>>) {
    const item = (await admin.get(`/api/admin/content/product/${slug}`)).body.data as Record<string, unknown>;
    const {
      id: _i,
      status: _st,
      sortOrder: _o,
      createdAt: _c,
      updatedAt: _u,
      updatedBy: _b,
      reviewedAt: _r,
      ...rest
    } = item;
    return rest;
  }

  it("saves a product's icon, colour and image, and the catalog returns them", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const body = { ...(await productBody(admin)), icon: "shield-check", iconColor: "#DC2626", image: PNG };
    const saved = await admin.put(`/api/admin/content/product/${slug}`).send(body);
    expect(saved.status, JSON.stringify(saved.body.error)).toBe(200);
    expect(saved.body.data).toMatchObject({ icon: "shield-check", iconColor: "#dc2626", image: PNG });

    const catalog = (await admin.get("/api/content/catalog")).body.data as { products: Record<string, unknown>[] };
    expect(catalog.products.find((p) => p.slug === slug)).toMatchObject({
      icon: "shield-check",
      iconColor: "#dc2626",
      image: PNG,
    });

    const cleared = await admin
      .put(`/api/admin/content/product/${slug}`)
      .send({ ...body, icon: "", iconColor: null, image: "" });
    expect(cleared.body.data).toMatchObject({ icon: null, iconColor: null, image: null });
  });

  it("refuses a bad icon name, colour or image", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const base = await productBody(admin);
    const tooBig = `data:image/png;base64,${"A".repeat(260 * 1024)}`;
    for (const bad of [
      { icon: "Shield Check" },
      { iconColor: "red" },
      { image: "data:text/html;base64,PGI+" },
      { image: tooBig },
    ]) {
      const res = await admin.put(`/api/admin/content/product/${slug}`).send({ ...base, ...bad });
      expect(res.status, JSON.stringify(Object.keys(bad))).toBe(400);
    }
  });

  it("gives steps an icon and colour that the demo screen receives", async () => {
    const admin = await signIn("admin@example.com", "admin-password-123");
    const step = (await admin.get(`/api/admin/content/step?product=${slug}`)).body.data[0] as Record<string, unknown>;
    const {
      id,
      position: _pos,
      status: _st,
      createdAt: _c,
      updatedAt: _u,
      updatedBy: _b,
      reviewedAt: _r,
      ...rest
    } = step;
    const saved = await admin
      .put(`/api/admin/content/step/${id}`)
      .send({ ...rest, icon: "rocket", iconColor: "#7c3aed" });
    expect(saved.status, JSON.stringify(saved.body.error)).toBe(200);
    const pkg = (await admin.get(`/api/content/products/${slug}`)).body.data as { steps: Record<string, unknown>[] };
    expect(pkg.steps.find((s) => s.id === id)).toMatchObject({ icon: "rocket", iconColor: "#7c3aed" });
  });
});
