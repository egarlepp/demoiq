/**
 * Single sign-on with Okta and Microsoft Entra ID (OpenID Connect, authorization code flow).
 * Same rules as CriteriaIQ's server/auth/oidcAuth.ts, so the apps behave alike:
 *
 *  1. Accounts are found by (provider, IdP user id) - Okta `sub`, Entra `oid` - never by email.
 *     Email is mutable at the IdP; joining on it would let an IdP admin take over an account.
 *  2. The email must be verified: Okta's `email_verified`, or for Entra the UPN
 *     (`preferred_username`, whose domain the tenant must have verified) or `xms_edov`.
 *     Guest accounts (`#EXT#` UPNs) fail by design.
 *  3. An existing DemoIQ account whose email matches is linked only after its owner types
 *     their DemoIQ password once (POST /link). Never automatically.
 *  4. PKCE (S256) + state + nonce, stored on the session at /login and deleted on first use
 *     at /callback, so a replayed callback fails.
 *  5. The session id is regenerated before the user is signed in (session fixation).
 *  6. Codes and tokens are never logged.
 *  7. SSO_DISABLE=true turns the feature off whatever the database says.
 *  8. Per-IP rate limits on /login and /callback.
 *  9. An Entra tenant is pinned: "common", "organizations" and "consumers" are refused.
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  discovery,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
  type Configuration,
} from "openid-client";
import { z } from "zod";
import { roleAtLeast, ROLES, type Role } from "@shared/roles";
import { ssoConfigs, users, type SsoConfig, type User } from "@shared/schema";
import { AZURE_MULTI_TENANT, SSO_LABELS, SSO_PROVIDERS, isSsoProvider, type SsoProvider, type SsoResultReason } from "@shared/sso";
import type { Db } from "../db";
import type { Env } from "../env";
import { writeAudit } from "../lib/audit";
import { decryptSecret, normalizeEmail, verifyPassword } from "../lib/crypto";
import { HttpError, ok, parseBody } from "../lib/http";
import { publicBaseUrl } from "../lib/public-url";
import { trimTrailingSlashes } from "@shared/strings";

const AZURE_AUTHORITY = "https://login.microsoftonline.com";
const FLOW_TTL_MS = 10 * 60 * 1000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const callbackPath = (provider: SsoProvider) => `/api/auth/sso/${provider}/callback`;
export const redirectUriFor = (baseUrl: string, provider: SsoProvider) => `${baseUrl}${callbackPath(provider)}`;

function log(message: string, meta: Record<string, unknown> = {}): void {
  console.log("[sso] %s %j", message, meta);
}

function errorSummary(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.replace(/(code|id_token|access_token|refresh_token|code_verifier)=[^&\s]+/g, "$1=[redacted]");
}

/** "acme.okta.com" or "https://acme.okta.com/" -> "https://acme.okta.com". */
export function normalizeOktaIssuer(raw: string): string {
  const trimmed = trimTrailingSlashes(raw.trim());
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** True only for a local test issuer; production never talks to an IdP over plain http. */
function isLocalHttp(url: URL, env: Env): boolean {
  return env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
}

/**
 * Issuer URLs to try, in order. Okta: a URL with a path (a custom authorization server) is
 * used as is; a bare domain tries the org server, then /oauth2/default. Entra: the tenant's
 * v2.0 issuer; a domain-form tenant is resolved to its GUID issuer first, because
 * openid-client requires the discovered issuer to equal the URL it was given.
 */
export async function issuerCandidates(row: Pick<SsoConfig, "provider" | "issuerUrl" | "tenantId">): Promise<URL[]> {
  if (row.provider === "azure") {
    const tenant = (row.tenantId ?? "").trim();
    if (!tenant || AZURE_MULTI_TENANT.has(tenant.toLowerCase())) throw new Error("A single directory (tenant) id or domain is required");
    const issuer = `${AZURE_AUTHORITY}/${encodeURIComponent(tenant)}/v2.0`;
    if (GUID.test(tenant)) return [new URL(issuer)];
    const res = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Tenant lookup failed (${res.status})`);
    const doc = (await res.json()) as { issuer?: unknown };
    if (typeof doc.issuer !== "string" || !doc.issuer.startsWith(`${AZURE_AUTHORITY}/`)) throw new Error("Tenant lookup returned an unexpected issuer");
    return [new URL(doc.issuer)];
  }
  const base = normalizeOktaIssuer(row.issuerUrl ?? "");
  const url = new URL(base);
  if (url.pathname && url.pathname !== "/") return [url];
  return [url, new URL(`${base}/oauth2/default`)];
}

/**
 * The IdP's durable user id and the email, plus whether the email can be trusted.
 * Okta: `sub`, `email`, `email_verified`. Entra: `oid` (the same for this person across
 * every app in the tenant; `sub` differs per app) and the UPN rule in contract 2.
 */
export function readIdentity(provider: SsoProvider, claims: Record<string, unknown>): { externalId: string; email: string; emailVerified: boolean } {
  const lower = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  if (provider === "azure") {
    const upn = lower(claims.preferred_username);
    const email = lower(claims.email) || upn;
    const emailVerified = claims.email_verified === true || claims.xms_edov === true || (Boolean(upn) && email === upn && !upn.includes("#ext#"));
    const oid = typeof claims.oid === "string" && claims.oid ? claims.oid : String(claims.sub ?? "");
    return { externalId: oid, email, emailVerified };
  }
  return { externalId: String(claims.sub ?? ""), email: lower(claims.email), emailVerified: claims.email_verified === true };
}

/** The highest role any of the person's groups maps to, or the default. */
export function roleFromGroups(groups: unknown, mapping: Record<string, Role>, fallback: Role): Role {
  const list = Array.isArray(groups) ? groups.filter((g): g is string => typeof g === "string") : typeof groups === "string" ? [groups] : [];
  const matched = list.map((g) => mapping[g]).filter((r): r is Role => Boolean(r));
  return [...ROLES].reverse().find((r) => matched.includes(r)) ?? fallback;
}

/** Enough is saved to attempt discovery; says nothing about `enabled`. */
export function hasProviderSettings(row: Pick<SsoConfig, "provider" | "issuerUrl" | "tenantId" | "clientId" | "clientSecret">): boolean {
  const issuerSource = row.provider === "azure" ? row.tenantId : row.issuerUrl;
  return Boolean(issuerSource && row.clientId && row.clientSecret);
}

export class SsoService {
  private readonly cache = new Map<SsoProvider, { config: Configuration; fingerprint: string }>();

  constructor(
    private readonly db: Db,
    private readonly env: Env,
  ) {}

  async getRow(provider: SsoProvider): Promise<SsoConfig | undefined> {
    const [row] = await this.db.select().from(ssoConfigs).where(eq(ssoConfigs.provider, provider)).limit(1);
    return row;
  }

  async enabledProviders(): Promise<SsoProvider[]> {
    if (this.env.SSO_DISABLE) return [];
    const rows = await this.db.select().from(ssoConfigs).where(eq(ssoConfigs.enabled, true));
    return SSO_PROVIDERS.filter((p) => rows.some((r) => r.provider === p && hasProviderSettings(r)));
  }

  /** Discovers the provider (cached until its settings change). Throws with a readable reason. */
  async discover(row: SsoConfig): Promise<Configuration> {
    if (!hasProviderSettings(row)) throw new Error("Settings are incomplete");
    const secret = decryptSecret(row.clientSecret!, this.env.ENCRYPTION_KEY);
    const fingerprint = [row.issuerUrl, row.tenantId, row.clientId, row.clientSecret].join("|");
    const cached = this.cache.get(row.provider);
    if (cached?.fingerprint === fingerprint) return cached.config;

    const failures: string[] = [];
    for (const issuer of await issuerCandidates(row)) {
      try {
        const config = await discovery(issuer, row.clientId!, undefined, ClientSecretBasic(secret), {
          timeout: 10,
          execute: isLocalHttp(issuer, this.env) ? [allowInsecureRequests] : [],
        });
        this.cache.set(row.provider, { config, fingerprint });
        return config;
      } catch (err) {
        failures.push(`${issuer.href}: ${errorSummary(err)}`);
      }
    }
    throw new Error(`Discovery failed. ${failures.join("; ")}`);
  }

  /** Loads an enabled provider, or null when it is off, incomplete or unreachable. */
  async load(provider: SsoProvider): Promise<{ row: SsoConfig; config: Configuration } | null> {
    if (this.env.SSO_DISABLE) return null;
    const row = await this.getRow(provider);
    if (!row?.enabled) return null;
    try {
      return { row, config: await this.discover(row) };
    } catch (err) {
      log("provider unavailable", { provider, err: errorSummary(err) });
      return null;
    }
  }

  forget(provider: SsoProvider): void {
    this.cache.delete(provider);
  }
}

const resultUrl = (reason: SsoResultReason, provider: SsoProvider) => `/sso/result?${new URLSearchParams({ reason, provider })}`;

const regenerate = (req: Request) => new Promise<void>((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
const saveSession = (req: Request) => new Promise<void>((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));

export function ssoRouter(db: Db, env: Env, sso: SsoService): Router {
  const router = Router();
  const limiter = (limit: number) =>
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (req, res) => {
        const provider = isSsoProvider(req.params.provider) ? req.params.provider : "okta";
        res.redirect(resultUrl("rate_limited", provider));
      },
    });
  const loginLimiter = limiter(30);
  const callbackLimiter = limiter(20);
  const linkLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { data: null, error: { code: "rate_limited", message: "Too many attempts. Try again in 15 minutes." } },
  });

  const fail = async (req: Request, res: Response, provider: SsoProvider, reason: SsoResultReason, email?: string, userId?: string) => {
    await writeAudit(db, userId && email ? { id: userId, email } : null, { action: "auth.sso_failed", detail: { provider, reason, email } }, req.ip);
    res.redirect(resultUrl(reason, provider));
  };

  const signIn = async (req: Request, user: User, provider: SsoProvider, action: string) => {
    await regenerate(req);
    req.session.userId = user.id;
    await saveSession(req);
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await writeAudit(db, { id: user.id, email: user.email }, { action, detail: { provider } }, req.ip);
  };

  /** Public: which "Sign in with …" buttons to show. Reveals nothing else. */
  router.get("/status", async (_req, res) => {
    const providers = await sso.enabledProviders();
    ok(res, { providers: providers.map((p) => ({ provider: p, label: SSO_LABELS[p], loginUrl: `/api/auth/sso/${p}/login` })) });
  });

  router.get("/:provider/login", loginLimiter, async (req, res) => {
    const provider = req.params.provider;
    if (!isSsoProvider(provider)) throw new HttpError(404, "not_found", "Unknown sign-in provider");
    const loaded = await sso.load(provider);
    if (!loaded) return res.redirect(resultUrl("sso_disabled", provider));

    const state = randomState();
    const nonce = randomNonce();
    const codeVerifier = randomPKCECodeVerifier();
    req.session.oidc = { provider, state, nonce, codeVerifier, createdAt: Date.now() };
    await saveSession(req);
    const url = buildAuthorizationUrl(loaded.config, {
      redirect_uri: redirectUriFor(publicBaseUrl(env, req), provider),
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: await calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: "S256",
    });
    res.redirect(url.href);
  });

  router.get("/:provider/callback", callbackLimiter, async (req, res) => {
    const provider = req.params.provider;
    if (!isSsoProvider(provider)) throw new HttpError(404, "not_found", "Unknown sign-in provider");

    const pending = req.session.oidc;
    // One use only: cleared before anything else so a replay can't run the callback again.
    delete req.session.oidc;
    if (!pending || pending.provider !== provider || Date.now() - pending.createdAt > FLOW_TTL_MS) {
      return fail(req, res, provider, "callback_expired");
    }
    const loaded = await sso.load(provider);
    if (!loaded) return res.redirect(resultUrl("sso_disabled", provider));
    const { row, config } = loaded;

    let claims: Record<string, unknown> | undefined;
    try {
      // The token request's redirect_uri is taken from this URL, so it must be the registered one.
      const base = publicBaseUrl(env, req);
      const current = new URL(redirectUriFor(base, provider));
      current.search = new URL(req.originalUrl, base).search;
      const tokens = await authorizationCodeGrant(config, current, {
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        pkceCodeVerifier: pending.codeVerifier,
        idTokenExpected: true,
      });
      claims = tokens.claims() as Record<string, unknown> | undefined;
    } catch (err) {
      log("token exchange failed", { provider, err: errorSummary(err) });
      return fail(req, res, provider, "idp_error");
    }
    if (!claims) return fail(req, res, provider, "idp_error");

    const { externalId, email, emailVerified } = readIdentity(provider, claims);
    if (!externalId) return fail(req, res, provider, "idp_error");
    if (!email) return fail(req, res, provider, "no_email");
    if (!emailVerified) return fail(req, res, provider, "email_not_verified", email);

    const mapping = row.roleMapping ?? {};
    const groupRole = roleFromGroups(claims[row.groupClaim], mapping, row.defaultRole);
    let [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.ssoProvider, provider), eq(users.ssoExternalId, externalId)))
      .limit(1);

    if (!user) {
      const [byEmail] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (byEmail?.ssoExternalId) return fail(req, res, provider, "linked_to_other_identity", email, byEmail.id);
      if (byEmail) {
        if (byEmail.disabledAt) return fail(req, res, provider, "user_disabled", email, byEmail.id);
        req.session.pendingSsoLink = { provider, externalId, email, createdAt: Date.now() };
        await saveSession(req);
        return res.redirect(resultUrl("link_password_required", provider));
      }
      if (!row.allowNewUsers) return fail(req, res, provider, "no_account", email);
      const domain = email.split("@")[1] ?? "";
      if (!row.allowedDomains.includes(domain)) return fail(req, res, provider, "domain_not_allowed", email);

      const name = typeof claims.name === "string" && claims.name.trim() ? claims.name.trim() : email.split("@")[0]!;
      const [created] = await db
        .insert(users)
        .values({ email, displayName: name.slice(0, 200), role: groupRole, ssoProvider: provider, ssoExternalId: externalId })
        .onConflictDoNothing()
        .returning();
      if (!created) return fail(req, res, provider, "email_in_use", email);
      await writeAudit(db, { id: created.id, email }, { action: "user.sso_create", targetType: "user", targetId: created.id, detail: { provider, role: groupRole } }, req.ip);
      await signIn(req, created, provider, "auth.sso_login");
      return res.redirect("/");
    }

    if (user.disabledAt) return fail(req, res, provider, "user_disabled", user.email, user.id);

    // Returning user: follow an email change at the IdP, and the group mapping if the admin asked for it.
    const updates: Partial<User> = {};
    if (user.email !== email) {
      const [clash] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, user.id))).limit(1);
      if (clash) return fail(req, res, provider, "email_in_use", user.email, user.id);
      updates.email = email;
    }
    if (row.syncRoleOnSignIn && groupRole !== user.role && !(await isLastAdmin(db, user, groupRole))) updates.role = groupRole;
    if (Object.keys(updates).length) {
      [user] = await db.update(users).set({ ...updates, updatedAt: new Date() }).where(eq(users.id, user.id)).returning();
      await writeAudit(db, { id: user!.id, email: user!.email }, { action: "user.sso_sync", targetType: "user", targetId: user!.id, detail: { provider, ...updates } }, req.ip);
    }
    await signIn(req, user!, provider, "auth.sso_login");
    res.redirect("/");
  });

  /** For the link page: whose account is waiting to be linked. */
  router.get("/link", (req, res) => {
    const pending = req.session.pendingSsoLink;
    ok(res, pending && Date.now() - pending.createdAt <= FLOW_TTL_MS ? { provider: pending.provider, label: SSO_LABELS[pending.provider], email: pending.email } : null);
  });

  /** Links the waiting SSO identity to the existing account after its owner proves the password. */
  router.post("/link", linkLimiter, async (req, res) => {
    const { password } = parseBody(z.object({ password: z.string().min(1).max(1024) }), req.body);
    const pending = req.session.pendingSsoLink;
    if (!pending || Date.now() - pending.createdAt > FLOW_TTL_MS) {
      delete req.session.pendingSsoLink;
      throw new HttpError(400, "link_expired", "The link request expired. Sign in with single sign-on again.");
    }
    const [user] = await db.select().from(users).where(eq(users.email, normalizeEmail(pending.email))).limit(1);
    if (!user || !user.passwordHash || user.disabledAt || user.ssoExternalId || !(await verifyPassword(password, user.passwordHash))) {
      await writeAudit(db, null, { action: "auth.sso_link_failed", detail: { provider: pending.provider, email: pending.email } }, req.ip);
      throw new HttpError(401, "invalid_credentials", "That password isn't right for this account");
    }
    const [linked] = await db
      .update(users)
      .set({ ssoProvider: pending.provider, ssoExternalId: pending.externalId, updatedAt: new Date() })
      .where(and(eq(users.id, user.id), isNull(users.ssoExternalId)))
      .returning();
    if (!linked) throw new HttpError(409, "already_linked", "This account was linked in the meantime");
    await writeAudit(db, { id: user.id, email: user.email }, { action: "user.sso_link", targetType: "user", targetId: user.id, detail: { provider: pending.provider } }, req.ip);
    await signIn(req, linked, pending.provider, "auth.sso_login");
    ok(res, { id: linked.id, email: linked.email, displayName: linked.displayName, role: linked.role });
  });

  return router;
}

/** Group sync never removes the last active admin; they'd lock everyone out of the admin console. */
async function isLastAdmin(db: Db, user: User, nextRole: Role): Promise<boolean> {
  if (user.role !== "admin" || roleAtLeast(nextRole, "admin")) return false;
  const [other] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), ne(users.id, user.id), isNull(users.disabledAt)))
    .limit(1);
  return !other;
}
