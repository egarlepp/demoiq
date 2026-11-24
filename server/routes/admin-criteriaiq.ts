import { Router } from "express";
import { requireRole } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import { CriteriaIqError, loadCriteriaIqConfig, testCriteriaIq } from "../integrations/criteriaiq";
import { auditFromRequest } from "../lib/audit";
import { ok } from "../lib/http";

/** Admin → Integrations → CriteriaIQ → Test connection. Checks the URL and key without creating anything. */
export function adminCriteriaIqRouter(db: Db, env: Env): Router {
  const router = Router();
  router.use(requireRole("admin"));
  router.post("/test", async (req, res) => {
    const cfg = await loadCriteriaIqConfig(db, env);
    if (!cfg) {
      ok(res, { ok: false, message: "Save the CriteriaIQ URL and an evaluation-requests:write API key first." });
      return;
    }
    try {
      const { solutions } = await testCriteriaIq(cfg);
      await auditFromRequest(db, req, {
        action: "criteriaiq.test",
        targetType: "setting",
        targetId: "criteriaiq",
        detail: { ok: true },
      });
      ok(res, { ok: true, solutions });
    } catch (err) {
      await auditFromRequest(db, req, {
        action: "criteriaiq.test",
        targetType: "setting",
        targetId: "criteriaiq",
        detail: { ok: false },
      });
      ok(res, { ok: false, message: err instanceof CriteriaIqError ? err.message : "The test request failed." });
    }
  });
  return router;
}
