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

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    DATABASE_URL: z.url({ error: "set it to your Postgres, like postgresql://user:password@host:5432/demoiq (README: Deploy on Dokploy)" }),
    PUBLIC_APP_URL: z.string().url().default("http://localhost:5000"),
    SESSION_SECRET: z.string().min(32, "must be at least 32 characters (openssl rand -hex 32)"),
    ENCRYPTION_KEY: keyFromEnv,
    /** Number of reverse proxies in front of the app (Traefik, nginx). Needed for secure cookies and real client IPs. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    BOOTSTRAP_ADMIN_EMAIL: optionalNonEmpty.pipe(z.string().email().optional()),
    BOOTSTRAP_ADMIN_PASSWORD: optionalNonEmpty.pipe(z.string().min(12).optional()),
    BOOTSTRAP_ADMIN_NAME: optionalNonEmpty,
    /** Emergency switch: turns single sign-on off whatever the admin settings say. */
    SSO_DISABLE: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    /** Load seed/content.json when the products table is empty at startup. */
    SEED_ON_FIRST_START: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
  })
  .refine((e) => Boolean(e.BOOTSTRAP_ADMIN_EMAIL) === Boolean(e.BOOTSTRAP_ADMIN_PASSWORD), {
    message: "BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be set together",
    path: ["BOOTSTRAP_ADMIN_PASSWORD"],
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".") || "(env)"}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}
