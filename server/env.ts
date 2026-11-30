import { z } from "zod";

const keyFromEnv = z
  .string()
  .trim()
  .transform((raw, ctx) => {
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (buf.length !== 32) {
      ctx.addIssue({ code: "custom", message: "must be 32 bytes, as 64 hex chars or base64 (openssl rand -hex 32)" });
      return z.NEVER;
    }
    return buf;
  });

const optionalNonEmpty = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const flag = (fallback: "true" | "false") =>
  z
    .enum(["true", "false", ""])
    .default(fallback)
    .transform((v) => (v === "" ? fallback === "true" : v === "true"));

/**
 * Everything has a default except DATABASE_URL, and docker-compose.yml sets that one. SESSION_SECRET and
 * ENCRYPTION_KEY come from the data directory when unset (server/secrets.ts fills them in before this runs).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  DATABASE_URL: z.url({ error: "is missing or not a postgres:// URL" }),
  /** DemoIQ's public address. Unset: taken from each request's host, as the proxy reports it. */
  PUBLIC_APP_URL: optionalNonEmpty.pipe(z.url().optional()),
  SESSION_SECRET: z.string().min(32, "must be at least 32 characters (openssl rand -hex 32)"),
  ENCRYPTION_KEY: keyFromEnv,
  /** Where generated secrets are kept. Mount a volume here. */
  DATA_DIR: optionalNonEmpty,
  /**
   * Number of reverse proxies in front of the app (Traefik, nginx): needed for secure cookies, real client IPs and
   * the public address. 1 suits Dokploy and most hosts. Set 0 when clients reach the app directly.
   */
  TRUST_PROXY: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().int().min(0).max(10).default(1)),
  /** Fixes the first-run setup code instead of a random one printed to the log. */
  SETUP_TOKEN: optionalNonEmpty.pipe(z.string().min(12, "must be at least 12 characters").optional()),
  /** Emergency switch: turns single sign-on off whatever the admin settings say. */
  SSO_DISABLE: flag("false"),
  /** Load seed/content.json (the starter roles) on a fresh install with no products or roles. */
  SEED_ON_FIRST_START: flag("true"),
  /**
   * After the encryption key was lost: start anyway with the new key, clearing the stored API keys and client secrets
   * the old key encrypted (they must be entered again).
   */
  ACCEPT_NEW_ENCRYPTION_KEY: flag("false"),
});

export type Env = z.infer<typeof envSchema>;

/** A setting DemoIQ can't start with. The startup error page lists the issues. */
export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  ${i}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".") || "(env)"}: ${i.message}`));
  }
  return parsed.data;
}
