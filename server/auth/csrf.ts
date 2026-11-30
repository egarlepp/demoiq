import type { RequestHandler } from "express";
import { trimTrailingSlashes } from "@shared/strings";
import { HttpError } from "../lib/http";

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
