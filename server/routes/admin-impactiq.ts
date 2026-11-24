import { Router } from "express";
import { requireRole } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import { ImpactIqError, loadImpactIqConfig, testImpactIq } from "../integrations/impactiq";
import { auditFromRequest } from "../lib/audit";
import { ok } from "../lib/http";

/** Admin → Integrations → ImpactIQ → Test connection. Checks the URL and key without logging anything. */
export function adminImpactIqRouter(db: Db, env: Env): Router {
  const router = Router();
  router.use(requireRole("admin"));
  router.post("/test", async (req, res) => {
    const cfg = await loadImpactIqConfig(db, env);
    if (!cfg) {
      ok(res, { ok: false, message: "Save the ImpactIQ URL and an activities:log API key first." });
      return;
    }
    try {
      await testImpactIq(cfg);
      await auditFromRequest(db, req, { action: "impactiq.test", targetType: "setting", targetId: "impactiq", detail: { ok: true } });
      ok(res, { ok: true, activityType: cfg.activityType });
    } catch (err) {
      await auditFromRequest(db, req, { action: "impactiq.test", targetType: "setting", targetId: "impactiq", detail: { ok: false } });
      ok(res, { ok: false, message: err instanceof ImpactIqError ? err.message : "The test request failed." });
    }
  });
  return router;
}
