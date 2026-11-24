import { Router } from "express";
import rateLimit from "express-rate-limit";
import { rescueAskBody } from "@shared/rescue";
import { requireAuth, requireRole } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import { AiError, callAi, loadAiConfig, type AiEndpoints } from "../ai/client";
import { answerFromDocs } from "../ai/rescue";
import { auditFromRequest } from "../lib/audit";
import { ok, parseBody } from "../lib/http";

/** Rescue Me's server side: documentation search plus, when configured, an AI answer with citations. */
export function rescueRouter(db: Db, env: Env, endpoints: AiEndpoints = {}): Router {
  const router = Router();
  router.use(requireAuth);
  // Each question can cost an AI call, so one person can't run up the bill by accident.
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    keyGenerator: (req) => req.user!.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { data: null, error: { code: "rate_limited", message: "Too many questions in a minute. Wait a moment and ask again." } },
  });
  router.post("/ask", limiter, async (req, res) => {
    const body = parseBody(rescueAskBody, req.body);
    ok(res, await answerFromDocs(db, await loadAiConfig(db, env), body, endpoints));
  });
  return router;
}

/** Admin → Integrations: checks the saved AI settings with one tiny request. */
export function adminAiRouter(db: Db, env: Env, endpoints: AiEndpoints = {}): Router {
  const router = Router();
  router.use(requireRole("admin"));
  router.post("/test", async (req, res) => {
    const cfg = await loadAiConfig(db, env);
    if (!cfg) {
      ok(res, { ok: false, message: "Pick a provider and save an API key first (Azure OpenAI also needs the endpoint and deployment name)." });
      return;
    }
    try {
      const reply = await callAi(cfg, { system: "Reply with the single word OK.", user: "Connection test", maxTokens: 200 }, endpoints);
      await auditFromRequest(db, req, { action: "ai.test", targetType: "setting", targetId: "ai", detail: { provider: cfg.provider, ok: true } });
      ok(res, { ok: true, provider: cfg.provider, model: reply.model });
    } catch (err) {
      await auditFromRequest(db, req, { action: "ai.test", targetType: "setting", targetId: "ai", detail: { provider: cfg.provider, ok: false } });
      ok(res, { ok: false, provider: cfg.provider, message: err instanceof AiError ? err.message : "The test request failed." });
    }
  });
  return router;
}
