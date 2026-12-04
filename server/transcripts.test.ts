/**
 * Admin → Integrations → Demo Transcripts: choosing a provider, saving its settings and testing the
 * connection, against a fake Gong, Outreach and Microsoft sign-in on localhost. Needs TEST_DATABASE_URL.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { sql } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFirstAdmin } from "./first-admin";
import { createApp } from "./app";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";
import { tokenRoles } from "./integrations/transcripts";
import { readSetting } from "./lib/settings";
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

const GONG_KEY = "gong-key-1234";
const GONG_SECRET = "gong-secret-5678";
const jwt = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

async function startFakes() {
  let teamsRoles = ["OnlineMeetingTranscript.Read.All"];
  let refreshCount = 0;
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.get("/v2/users", (req, res) => {
    const want = `Basic ${Buffer.from(`${GONG_KEY}:${GONG_SECRET}`).toString("base64")}`;
    if (req.headers.authorization !== want) return res.status(401).json({ errors: ["bad key"] });
    res.json({ users: [{ id: "1" }] });
  });
  app.post("/outreach/token", (req, res) => {
    const body = req.body as Record<string, string>;
    if (body.grant_type !== "refresh_token" || body.refresh_token !== `refresh-${refreshCount}`)
      return res.status(400).json({ error: "invalid_grant" });
    refreshCount += 1;
    res.json({ access_token: "outreach-access", refresh_token: `refresh-${refreshCount}` });
  });
  app.post("/login/:tenant/oauth2/v2.0/token", (req, res) => {
    const body = req.body as Record<string, string>;
    if (body.client_secret !== "teams-secret-1234")
      return res.status(401).json({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x" });
    res.json({ access_token: jwt({ roles: teamsRoles }) });
  });
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return {
    url,
    setTeamsRoles: (r: string[]) => {
      teamsRoles = r;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe("tokenRoles", () => {
  it("reads the roles claim and ignores anything else", () => {
    expect(tokenRoles(jwt({ roles: ["A", 3, "B"] }))).toEqual(["A", "B"]);
    expect(tokenRoles(jwt({}))).toEqual([]);
    expect(tokenRoles("not-a-token")).toEqual([]);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("Demo Transcripts integration", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "55".repeat(32),
  });
  let db: Db;
  let closeDb: () => Promise<void>;
  let fakes: Awaited<ReturnType<typeof startFakes>>;
  let admin: request.Agent;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    closeDb = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
    await createFirstAdmin(db, { email: "admin@example.com", password: "admin-password-123" });
    fakes = await startFakes();
    app = createApp({
      db,
      pool: created.pool,
      env,
      transcriptEndpoints: { outreachToken: `${fakes.url}/outreach/token`, microsoftLogin: `${fakes.url}/login` },
    });
    admin = await csrfAgent(app);
    expect(
      (await admin.post("/api/auth/login").send({ email: "admin@example.com", password: "admin-password-123" })).status,
    ).toBe(200);
    await withCsrf(admin);
  });

  afterAll(async () => {
    await fakes?.close();
    await closeDb?.();
  });

  const put = (key: string, value: unknown) => admin.put(`/api/admin/settings/${key}`).send({ value });
  const test = async () => (await admin.post("/api/admin/transcripts/test")).body.data as { ok: boolean; message: string };

  it("asks for a provider, then for its fields", async () => {
    expect(await test()).toMatchObject({ ok: false, message: "Choose a transcript provider first." });
    expect((await put("transcripts.provider", "zoom")).status).toBe(400);
    expect((await put("transcripts.provider", "gong")).status).toBe(200);
    expect(await test()).toMatchObject({ ok: false, message: "Fill in every Gong field first." });
  });

  it("checks Gong with basic auth and keeps the secret out of the settings list", async () => {
    await put("transcripts.gong.baseUrl", fakes.url);
    await put("transcripts.gong.accessKey", GONG_KEY);
    await put("transcripts.gong.accessKeySecret", "wrong-secret-0000");
    expect(await test()).toMatchObject({ ok: false, message: "Gong refused the access key and secret." });
    await put("transcripts.gong.accessKeySecret", GONG_SECRET);
    expect(await test()).toMatchObject({ ok: true, message: "Connected to Gong." });
    const list = (await admin.get("/api/admin/settings")).body.data as { key: string; value: unknown; configured: boolean }[];
    expect(list.find((s) => s.key === "transcripts.gong.accessKeySecret")).toMatchObject({ value: null, configured: true });
  });

  it("checks Kaia through Outreach and saves the refresh token Outreach sends back", async () => {
    await put("transcripts.provider", "kaia");
    await put("transcripts.kaia.clientId", "outreach-app-id");
    await put("transcripts.kaia.clientSecret", "outreach-app-secret");
    await put("transcripts.kaia.refreshToken", "refresh-0");
    expect(await test()).toMatchObject({ ok: true });
    expect(await readSetting(db, "transcripts.kaia.refreshToken", env.ENCRYPTION_KEY)).toBe("refresh-1");
    // The rotated token works the next time too.
    expect(await test()).toMatchObject({ ok: true });
    await put("transcripts.kaia.refreshToken", "refresh-stale");
    expect((await test()).message).toMatch(/Outreach refused/);
  });

  it("checks Teams and says when the transcript permission is missing", async () => {
    await put("transcripts.provider", "teams");
    await put("transcripts.teams.tenantId", "acme.com");
    expect((await put("transcripts.teams.clientId", "not-a-guid")).status).toBe(400);
    await put("transcripts.teams.clientId", "11111111-2222-3333-4444-555555555555");
    await put("transcripts.teams.clientSecret", "wrong-secret-1234");
    expect((await test()).message).toBe(
      "Microsoft refused the tenant id, client id or secret: AADSTS7000215: Invalid client secret provided.",
    );
    await put("transcripts.teams.clientSecret", "teams-secret-1234");
    fakes.setTeamsRoles(["User.Read.All"]);
    expect((await test()).message).toMatch(/OnlineMeetingTranscript\.Read\.All/);
    fakes.setTeamsRoles(["OnlineMeetingTranscript.Read.All"]);
    expect(await test()).toMatchObject({ ok: true, message: expect.stringMatching(/Microsoft Teams/) });
  });

  it("is admins only", async () => {
    const res = await (await csrfAgent(app)).post("/api/admin/transcripts/test");
    expect(res.status).toBe(401);
  });
});
