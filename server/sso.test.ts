/**
 * Single sign-on against a fake OpenID Connect provider running on localhost.
 * Needs TEST_DATABASE_URL, like app.test.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { sql } from "drizzle-orm";
import express from "express";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "@shared/schema";
import { createApp } from "./app";
import { readIdentity, roleFromGroups } from "./auth/sso";
import { createFirstAdmin } from "./first-admin";
import { createDb, runMigrations, type Db } from "./db";
import { loadEnv } from "./env";
import { csrfAgent, withCsrf } from "./test-fixtures/csrf";

describe("readIdentity", () => {
  it("trusts Okta's email only when verified", () => {
    expect(readIdentity("okta", { sub: "00u1", email: "A@Acme.com", email_verified: true })).toEqual({ externalId: "00u1", email: "a@acme.com", emailVerified: true });
    expect(readIdentity("okta", { sub: "00u1", email: "a@acme.com" }).emailVerified).toBe(false);
  });

  it("uses Entra's oid and accepts the UPN as a verified email, but not guests", () => {
    const member = readIdentity("azure", { sub: "per-app", oid: "obj-1", preferred_username: "Pat@Acme.com" });
    expect(member).toEqual({ externalId: "obj-1", email: "pat@acme.com", emailVerified: true });
    const guest = readIdentity("azure", { oid: "obj-2", preferred_username: "pat_gmail.com#EXT#@acme.onmicrosoft.com" });
    expect(guest.emailVerified).toBe(false);
    const otherMail = readIdentity("azure", { oid: "obj-3", preferred_username: "pat@acme.com", email: "pat@personal.example" });
    expect(otherMail.emailVerified).toBe(false);
  });

  it("maps groups to the highest matching role", () => {
    const mapping = { "DemoIQ Admins": "admin", SEs: "se" } as const;
    expect(roleFromGroups(["SEs", "DemoIQ Admins"], mapping, "rep")).toBe("admin");
    expect(roleFromGroups(["Other"], mapping, "rep")).toBe("rep");
    expect(roleFromGroups("SEs", mapping, "rep")).toBe("se");
    expect(roleFromGroups(undefined, mapping, "se")).toBe("se");
  });
});

/** A minimal OpenID provider: discovery, JWKS, and a token endpoint that checks PKCE and the client secret. */
async function startFakeIdp(clientId: string, clientSecret: string) {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map<string, { nonce: string; challenge: string; claims: Record<string, unknown> }>();
  const idp = express();
  idp.use(express.urlencoded({ extended: false }));
  let base = "";
  idp.get("/.well-known/openid-configuration", (_req, res) => {
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      jwks_uri: `${base}/jwks`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
    });
  });
  idp.get("/jwks", (_req, res) => res.json({ keys: [jwk] }));
  idp.post("/token", async (req, res) => {
    const auth = Buffer.from(String(req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString();
    const [id, secret] = auth.split(":").map(decodeURIComponent);
    const grant = codes.get(String(req.body.code));
    codes.delete(String(req.body.code));
    const verifierOk = grant && createHash("sha256").update(String(req.body.code_verifier)).digest("base64url") === grant.challenge;
    if (id !== clientId || secret !== clientSecret || !grant || !verifierOk) return res.status(400).json({ error: "invalid_grant" });
    const idToken = await new SignJWT({ ...grant.claims, nonce: grant.nonce })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(base)
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey as CryptoKey);
    res.json({ access_token: "at", token_type: "Bearer", expires_in: 300, id_token: idToken });
  });
  const server: Server = await new Promise((resolve) => {
    const s = idp.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** Plays the browser's trip to the IdP: returns the callback query for the given identity. */
  const authorize = (location: string, claims: Record<string, unknown>) => {
    const url = new URL(location);
    const code = randomBytes(16).toString("hex");
    codes.set(code, { nonce: url.searchParams.get("nonce")!, challenge: url.searchParams.get("code_challenge")!, claims });
    return `?code=${code}&state=${url.searchParams.get("state")}`;
  };
  return { base, authorize, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("single sign-on", () => {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: url ?? "postgres://unused/unused",
    SESSION_SECRET: "t".repeat(40),
    ENCRYPTION_KEY: "22".repeat(32),
  });
  let db: Db;
  let close: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let idp: Awaited<ReturnType<typeof startFakeIdp>>;

  beforeAll(async () => {
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    close = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
    await createFirstAdmin(db, { email: "admin@example.com", password: "admin-password-123" });
    app = createApp({ db, pool: created.pool, env });
    idp = await startFakeIdp("demoiq-client", "s3cret-value");
  });

  afterAll(async () => {
    await idp?.close();
    await close?.();
  });

  const admin = async () => {
    const agent = await csrfAgent(app);
    expect((await agent.post("/api/auth/login").send({ email: "admin@example.com", password: "admin-password-123" })).status).toBe(200);
    await withCsrf(agent);
    return agent;
  };

  const oktaSettings = {
    enabled: true,
    issuerUrl: "",
    clientId: "demoiq-client",
    clientSecret: "s3cret-value",
    allowNewUsers: true,
    allowedDomains: ["acme.com"],
    defaultRole: "rep",
    roleMapping: [{ group: "DemoIQ SEs", role: "se" }],
  };

  /** Runs login -> IdP -> callback in one browser and returns that browser and where it landed. */
  const ssoSignIn = async (claims: Record<string, unknown>, agent = request.agent(app)) => {
    const start = await agent.get("/api/auth/sso/okta/login");
    expect(start.status).toBe(302);
    const back = await agent.get(`/api/auth/sso/okta/callback${idp.authorize(start.headers.location!, claims)}`);
    // The callback replaced the session, as in the browser; fetch a token for the new one.
    await withCsrf(agent);
    return { agent, location: back.headers.location as string };
  };

  it("hides the button and refuses sign-in until an admin turns it on", async () => {
    expect((await request(app).get("/api/auth/sso/status")).body.data.providers).toEqual([]);
    const res = await request(app).get("/api/auth/sso/okta/login");
    expect(res.headers.location).toBe("/sso/result?reason=sso_disabled&provider=okta");
  });

  it("validates settings, keeps the secret encrypted, and tests the connection", async () => {
    const a = await admin();
    expect((await a.put("/api/admin/sso/okta").send({ ...oktaSettings, clientSecret: "", issuerUrl: idp.base })).body.error.code).toBe("incomplete");
    expect((await a.put("/api/admin/sso/okta").send({ ...oktaSettings, issuerUrl: idp.base, allowedDomains: [] })).body.error.code).toBe("domains_required");
    expect((await a.put("/api/admin/sso/azure").send({ ...oktaSettings, tenantId: "common" })).body.error.code).toBe("invalid_tenant");

    const saved = await a.put("/api/admin/sso/okta").send({ ...oktaSettings, issuerUrl: idp.base });
    expect(saved.status).toBe(200);
    // No PUBLIC_APP_URL: the address comes from the request, so here the test server's own.
    expect(saved.body.data).toMatchObject({ enabled: true, clientSecretSet: true });
    expect(saved.body.data.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/auth\/sso\/okta\/callback$/);
    // Behind a proxy (TRUST_PROXY defaults to 1), the forwarded scheme and host are DemoIQ's public address.
    const proxied = await a.get("/api/admin/sso").set("X-Forwarded-Proto", "https").set("X-Forwarded-Host", "demoiq.example.com");
    expect(proxied.body.data.providers[0].redirectUri).toBe("https://demoiq.example.com/api/auth/sso/okta/callback");
    expect(JSON.stringify(saved.body)).not.toContain("s3cret-value");

    // A blank secret on a later save keeps the stored one.
    expect((await a.put("/api/admin/sso/okta").send({ ...oktaSettings, issuerUrl: idp.base, clientSecret: "" })).body.data.clientSecretSet).toBe(true);
    expect((await a.post("/api/admin/sso/okta/test")).body.data).toMatchObject({ ok: true, issuer: idp.base });
    expect((await request(app).get("/api/auth/sso/status")).body.data.providers).toEqual([{ provider: "okta", label: "Okta", loginUrl: "/api/auth/sso/okta/login" }]);
  });

  it("creates an account on first sign-in from an allowed domain, with the mapped role", async () => {
    const { agent, location } = await ssoSignIn({ sub: "okta-1", email: "Sam@Acme.com", email_verified: true, name: "Sam Lee", groups: ["DemoIQ SEs"] });
    expect(location).toBe("/");
    expect((await agent.get("/api/auth/me")).body.data).toMatchObject({ email: "sam@acme.com", displayName: "Sam Lee", role: "se" });

    // Same person again: found by IdP id even after their email changes there.
    const again = await ssoSignIn({ sub: "okta-1", email: "sam.lee@acme.com", email_verified: true });
    expect((await again.agent.get("/api/auth/me")).body.data.email).toBe("sam.lee@acme.com");
  });

  it("refuses unverified emails, other domains, and replayed callbacks", async () => {
    expect((await ssoSignIn({ sub: "okta-2", email: "x@acme.com", email_verified: false })).location).toContain("reason=email_not_verified");
    expect((await ssoSignIn({ sub: "okta-3", email: "x@other.com", email_verified: true })).location).toContain("reason=domain_not_allowed");

    const agent = request.agent(app);
    const start = await agent.get("/api/auth/sso/okta/login");
    const query = idp.authorize(start.headers.location!, { sub: "okta-4", email: "y@acme.com", email_verified: true });
    expect((await agent.get(`/api/auth/sso/okta/callback${query}`)).headers.location).toBe("/");
    expect((await agent.get(`/api/auth/sso/okta/callback${query}`)).headers.location).toContain("reason=callback_expired");
    // A callback with no login started in this browser is refused too.
    expect((await request(app).get(`/api/auth/sso/okta/callback${query}`)).headers.location).toContain("reason=callback_expired");
  });

  it("links an existing account only after its password is confirmed", async () => {
    const a = await admin();
    await a.post("/api/admin/users").send({ email: "jo@acme.com", displayName: "Jo", role: "admin", password: "jo-password-1234" });

    const { agent, location } = await ssoSignIn({ sub: "okta-5", email: "jo@acme.com", email_verified: true, groups: [] });
    expect(location).toContain("reason=link_password_required");
    expect((await agent.get("/api/auth/me")).body.data).toBeNull();
    expect((await agent.get("/api/auth/sso/link")).body.data).toEqual({ provider: "okta", label: "Okta", email: "jo@acme.com" });

    expect((await agent.post("/api/auth/sso/link").send({ password: "wrong-password" })).status).toBe(401);
    const linked = await agent.post("/api/auth/sso/link").send({ password: "jo-password-1234" });
    expect(linked.status).toBe(200);
    await withCsrf(agent);
    // The role stays as the admin set it; group sync is off.
    expect((await agent.get("/api/auth/me")).body.data).toMatchObject({ email: "jo@acme.com", role: "admin" });

    // Next time no password is needed.
    expect((await ssoSignIn({ sub: "okta-5", email: "jo@acme.com", email_verified: true })).location).toBe("/");
    // Another IdP identity claiming the same email is refused.
    expect((await ssoSignIn({ sub: "okta-6", email: "jo@acme.com", email_verified: true })).location).toContain("reason=linked_to_other_identity");

    const jo = (await a.get("/api/admin/users")).body.data.find((u: { email: string }) => u.email === "jo@acme.com");
    expect(jo).toMatchObject({ ssoProvider: "okta", hasPassword: true });
    await a.patch(`/api/admin/users/${jo.id}`).send({ unlinkSso: true });
    expect((await ssoSignIn({ sub: "okta-5", email: "jo@acme.com", email_verified: true })).location).toContain("reason=link_password_required");
  });

  it("keeps disabled people out and follows group changes when sync is on", async () => {
    const a = await admin();
    await a.put("/api/admin/sso/okta").send({ ...oktaSettings, issuerUrl: idp.base, clientSecret: "", syncRoleOnSignIn: true });
    const demoted = await ssoSignIn({ sub: "okta-1", email: "sam.lee@acme.com", email_verified: true, groups: [] });
    expect((await demoted.agent.get("/api/auth/me")).body.data.role).toBe("rep");

    const sam = (await a.get("/api/admin/users")).body.data.find((u: { email: string }) => u.email === "sam.lee@acme.com");
    await a.patch(`/api/admin/users/${sam.id}`).send({ disabled: true });
    expect((await ssoSignIn({ sub: "okta-1", email: "sam.lee@acme.com", email_verified: true })).location).toContain("reason=user_disabled");

    // With new accounts off, unknown people are refused.
    await a.put("/api/admin/sso/okta").send({ ...oktaSettings, issuerUrl: idp.base, clientSecret: "", allowNewUsers: false });
    expect((await ssoSignIn({ sub: "okta-9", email: "new@acme.com", email_verified: true })).location).toContain("reason=no_account");
    const rows = await db.select({ email: users.email }).from(users);
    expect(rows.some((r) => r.email === "new@acme.com")).toBe(false);
  });
});
