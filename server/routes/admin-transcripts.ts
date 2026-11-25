import { Router } from "express";
import { TRANSCRIPT_PROVIDER_LABELS } from "@shared/settings-registry";
import { requireRole } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import {
  DEFAULT_ENDPOINTS,
  TranscriptError,
  loadTranscriptConfig,
  testTranscripts,
  type TranscriptEndpoints,
} from "../integrations/transcripts";
import { auditFromRequest } from "../lib/audit";
import { ok } from "../lib/http";
import { saveSetting } from "../lib/settings";

/** Admin → Integrations → Demo Transcripts → Test connection. Reads no calls. */
export function adminTranscriptsRouter(db: Db, env: Env, endpoints: TranscriptEndpoints = DEFAULT_ENDPOINTS): Router {
  const router = Router();
  router.use(requireRole("admin"));
  router.post("/test", async (req, res) => {
    const loaded = await loadTranscriptConfig(db, env);
    if (loaded.status === "off") {
      ok(res, { ok: false, message: "Choose a transcript provider first." });
      return;
    }
    if (loaded.status === "incomplete") {
      ok(res, { ok: false, message: `Fill in every ${TRANSCRIPT_PROVIDER_LABELS[loaded.provider]} field first.` });
      return;
    }
    const provider = loaded.config.provider;
    try {
      const result = await testTranscripts(loaded.config, endpoints);
      // Outreach replaces the refresh token on every use; keep the new one or the next call fails.
      if (result.newRefreshToken) {
        await saveSetting(db, "transcripts.kaia.refreshToken", result.newRefreshToken, {
          encryptionKey: env.ENCRYPTION_KEY,
          actorId: req.user!.id,
        });
      }
      await auditFromRequest(db, req, {
        action: "transcripts.test",
        targetType: "setting",
        targetId: "transcripts",
        detail: { provider, ok: true },
      });
      ok(res, { ok: true, provider, message: result.message });
    } catch (err) {
      await auditFromRequest(db, req, {
        action: "transcripts.test",
        targetType: "setting",
        targetId: "transcripts",
        detail: { provider, ok: false },
      });
      ok(res, { ok: false, provider, message: err instanceof TranscriptError ? err.message : "The test request failed." });
    }
  });
  return router;
}
