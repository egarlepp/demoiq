import type { Request } from "express";
import type { Env } from "../env";
import { trimTrailingSlashes } from "@shared/strings";

/**
 * DemoIQ's public address: PUBLIC_APP_URL when set, otherwise the scheme and host the request arrived on. Behind a
 * proxy that relies on TRUST_PROXY, so Express reads X-Forwarded-Proto and X-Forwarded-Host.
 */
export function publicBaseUrl(env: Env, req: Request): string {
  if (env.PUBLIC_APP_URL) return trimTrailingSlashes(env.PUBLIC_APP_URL);
  return `${req.protocol}://${req.host || `localhost:${env.PORT}`}`;
}
