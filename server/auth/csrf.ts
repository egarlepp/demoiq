import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import { trimTrailingSlashes } from "@shared/strings";
import { HttpError, ok } from "../lib/http";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Refuses state-changing API requests that a browser sent from another site (OWASP "verify origin with standard
 * headers"). This backs up the SameSite=Lax session cookie, so a cross-site form or script can't act as the user.
 *
 * - Safe methods (GET, HEAD, OPTIONS) always pass: they change nothing.
 * - `Sec-Fetch-Site: same-origin` (or `none`, typed by the user) passes.
 * - Otherwise an `Origin` header must equal DemoIQ's own origin: PUBLIC_APP_URL when set, else the scheme and host
 *   the request arrived on.
 * - A request with neither header isn't from a browser (curl, server-to-server, tests) and carries no ambient
 *   cookies an attacker could ride on, so it passes.
 */
export function requireSameOrigin(publicAppUrl: string | undefined): RequestHandler {
  const configured = publicAppUrl ? new URL(trimTrailingSlashes(publicAppUrl)).origin : null;
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const site = req.get("sec-fetch-site");
    if (site === "same-origin" || site === "none") return next();
    const origin = req.get("origin");
    if (origin === undefined) {
      if (site === undefined) return next();
      return next(new HttpError(403, "cross_site_request", "This request came from another site and was refused."));
    }
    const own = configured ?? `${req.protocol}://${req.host}`;
    if (origin === own) return next();
    next(new HttpError(403, "cross_site_request", "This request came from another site and was refused."));
  };
}

/** The header the client sends its CSRF token in (lusca reads it lower-cased). */
export const CSRF_HEADER = "x-csrf-token";
/** Where the per-session CSRF secret lives in the session. */
const CSRF_SECRET_KEY = "csrfSecret";
const SALT_BYTES = 16;

function sessionSecret(req: Request): string | undefined {
  const secret: unknown = req.session?.csrfSecret;
  return typeof secret === "string" && secret.length > 0 ? secret : undefined;
}

/** A fresh token for one secret: random salt + HMAC-SHA256(secret, salt). Masked per call, so it never repeats. */
function tokenFor(secret: string): string {
  const salt = randomBytes(SALT_BYTES).toString("base64url");
  return `${salt}.${createHmac("sha256", secret).update(salt).digest("base64url")}`;
}

/** Whether `token` was made from the session's secret. Constant-time; any malformed input is simply invalid. */
export function isValidCsrfToken(req: Request, token: unknown): boolean {
  const secret = sessionSecret(req);
  if (!secret || typeof token !== "string" || token.length > 256) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(token.slice(0, dot)).digest("base64url"));
  const given = Buffer.from(token.slice(dot + 1));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Token scheme for `lusca.csrf` (synchronizer token pattern). It replaces lusca's default, which uses
 * `crypto.pseudoRandomBytes`, a `Math.random` salt and SHA-1, and which writes a secret into every session on every
 * request. This one only reads the secret here: a secret is created by `GET /api/auth/csrf` (issueCsrfToken), so
 * anonymous page loads don't fill the session table.
 */
export const csrfTokens = {
  create(req: Request, _secretKey: string) {
    const secret = sessionSecret(req) ?? "";
    return { secret, token: secret ? tokenFor(secret) : "", validate: isValidCsrfToken };
  },
};

/** lusca's settings, shared by the app and the tests. */
export const CSRF_OPTIONS = { impl: csrfTokens, header: CSRF_HEADER, secret: CSRF_SECRET_KEY };

/** Creates the session's CSRF secret when it has none, and returns a token for it. */
export function issueCsrfToken(req: Request): string {
  let secret = sessionSecret(req);
  if (!secret) {
    secret = randomBytes(32).toString("base64url");
    req.session.csrfSecret = secret;
  }
  return tokenFor(secret);
}

/** GET /api/auth/csrf: the token the client sends in the X-CSRF-Token header on every POST, PUT, PATCH and DELETE. */
export const csrfTokenRoute: RequestHandler = (req, res) => {
  res.set("Cache-Control", "no-store");
  ok(res, { token: issueCsrfToken(req), header: CSRF_HEADER });
};

/** lusca reports a missing or wrong token as a plain Error; answer it in the API's own envelope. */
export const csrfErrorHandler: ErrorRequestHandler = (err, _req, _res, next) => {
  if (err instanceof Error && /^CSRF token (missing|mismatch)$/.test(err.message)) {
    next(new HttpError(403, "csrf_invalid", "Your session's security token is missing or out of date. Reload the page and try again."));
    return;
  }
  next(err);
};
