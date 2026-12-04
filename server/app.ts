import express, { type Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import lusca from "lusca";
import path from "node:path";
import type pg from "pg";
import { sql } from "drizzle-orm";
import "./auth/types";
import { CSRF_OPTIONS, csrfErrorHandler, csrfTokenRoute, requireSameOrigin } from "./auth/csrf";
import { loadUser } from "./auth/middleware";
import { authRouter } from "./auth/routes";
import { createSessionMiddleware } from "./auth/session";
import { SsoService, ssoRouter } from "./auth/sso";
import type { Db } from "./db";
import { DocSync } from "./docs/sync";
import type { Env } from "./env";
import { errorHandler, HttpError, ok } from "./lib/http";
import { adminRouter } from "./routes/admin";
import { adminContentRouter } from "./routes/admin-content";
import { adminInsightsRouter } from "./routes/admin-insights";
import { adminSsoRouter } from "./routes/admin-sso";
import { contentRouter } from "./routes/content";
import { demosRouter } from "./routes/demos";
import { adminDocsRouter, docsSearchRouter } from "./routes/docs";
import { adminCriteriaIqRouter } from "./routes/admin-criteriaiq";
import { adminTranscriptsRouter } from "./routes/admin-transcripts";
import type { TranscriptEndpoints } from "./integrations/transcripts";
import { adminAiRouter, rescueRouter } from "./routes/rescue";
import type { AiEndpoints } from "./ai/client";
import { SetupGate } from "./first-admin";
import { setupRouter } from "./routes/setup";

export interface AppDeps {
  db: Db;
  pool: pg.Pool;
  env: Env;
  /** Directory holding the built client. Omitted in dev (Vite serves it) and in tests. */
  staticDir?: string;
  /** The documentation sync service. index.ts passes its own so it can run the scheduler; tests inject fake GitHub endpoints. */
  docSync?: DocSync;
  /** AI provider endpoint overrides, for tests. */
  aiEndpoints?: AiEndpoints;
  /** First-run setup code. index.ts passes the one it printed; tests pass a known one. */
  setup?: SetupGate;
  /** Outreach and Microsoft sign-in URLs for the Demo Transcripts check, for tests. */
  transcriptEndpoints?: TranscriptEndpoints;
}

export function createApp({
  db,
  pool,
  env,
  staticDir,
  docSync = new DocSync(db, env),
  aiEndpoints = {},
  setup = new SetupGate(),
  transcriptEndpoints,
}: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  if (env.TRUST_PROXY > 0) app.set("trust proxy", env.TRUST_PROXY);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", async (_req, res) => {
    await db.execute(sql`select 1`);
    ok(res, { status: "ok" });
  });

  app.use(
    "/api",
    createSessionMiddleware({
      pool,
      secret: env.SESSION_SECRET,
      // Without PUBLIC_APP_URL, cookies are secure whenever the request came in over HTTPS (per the proxy).
      secureCookies: env.PUBLIC_APP_URL ? env.PUBLIC_APP_URL.startsWith("https://") : "auto",
    }),
  );
  app.use("/api", requireSameOrigin(env.PUBLIC_APP_URL));
  // Synchronizer-token CSRF check on every state-changing API request (GET, HEAD and OPTIONS pass). No route is
  // exempt: the SSO callbacks are GETs, and DemoIQ takes no webhooks. The client gets its token from GET /api/auth/csrf.
  app.use("/api", lusca.csrf(CSRF_OPTIONS));
  app.use("/api", csrfErrorHandler);
  const csrfLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false });
  app.get("/api/auth/csrf", csrfLimiter, csrfTokenRoute);
  app.use("/api", loadUser(db));
  const sso = new SsoService(db, env);
  app.use("/api/setup", setupRouter(db, setup));
  app.use("/api/auth/sso", ssoRouter(db, env, sso));
  app.use("/api/auth", authRouter(db));
  app.use("/api/content", contentRouter(db));
  app.use("/api/demos", demosRouter(db, env));
  app.use("/api/admin/content", adminContentRouter(db));
  app.use("/api/admin/insights", adminInsightsRouter(db));
  app.use("/api/admin/sso", adminSsoRouter(db, env, sso));
  app.use("/api/docs", docsSearchRouter(db));
  app.use("/api/admin/docs", adminDocsRouter(db, env, docSync));
  app.use("/api/rescue", rescueRouter(db, env, aiEndpoints));
  app.use("/api/admin/ai", adminAiRouter(db, env, aiEndpoints));
  app.use("/api/admin/criteriaiq", adminCriteriaIqRouter(db, env));
  app.use("/api/admin/transcripts", adminTranscriptsRouter(db, env, transcriptEndpoints));
  app.use("/api/admin", adminRouter(db, env.ENCRYPTION_KEY));
  app.use("/api", () => {
    throw new HttpError(404, "not_found", "No such API route");
  });

  if (staticDir) {
    app.use(express.static(staticDir, { index: false, maxAge: "1h" }));
    // The client-side routes all serve index.html from disk; limit how often one address can ask for it.
    const pageLimiter = rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false });
    app.get(/^(?!\/api\/).*/, pageLimiter, (_req, res) => res.sendFile(path.join(staticDir, "index.html")));
  }

  app.use(errorHandler);
  return app;
}
