import { asc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { ICON_COLORS } from "@shared/icons";
import { products } from "@shared/schema";
import { requireRole } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import {
  CriteriaIqError,
  getCriteriaIqOptions,
  loadCriteriaIqConfig,
  testCriteriaIq,
  type CriteriaIqConfig,
} from "../integrations/criteriaiq";
import { fetchSolutionGraphic, lucideKebab, matchSolution } from "../integrations/criteriaiq-icons";
import { auditFromRequest } from "../lib/audit";
import { HttpError, ok, parseBody } from "../lib/http";
import { ensureBaseline, recordVersion } from "./admin-content";

/** CriteriaIQ draws a solution's icon in its primary blue; DemoIQ's matching swatch. */
const CRITERIAIQ_ICON_COLOR = ICON_COLORS[0];

const copyBody = z.object({
  pairs: z
    .array(z.object({ productSlug: z.string().min(1).max(200), solutionId: z.number().int().positive() }))
    .min(1)
    .max(200),
});

async function requireConfig(db: Db, env: Env): Promise<CriteriaIqConfig> {
  const cfg = await loadCriteriaIqConfig(db, env);
  if (!cfg) throw new HttpError(400, "criteriaiq_not_configured", "Save the CriteriaIQ URL and API key first.");
  return cfg;
}

async function solutionsFrom(cfg: CriteriaIqConfig) {
  try {
    return (await getCriteriaIqOptions(cfg)).solutions;
  } catch (err) {
    if (err instanceof CriteriaIqError) throw new HttpError(502, "criteriaiq_error", err.message);
    throw err;
  }
}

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

  /** Each DemoIQ solution next to the CriteriaIQ solution whose name matches best. */
  router.get("/icons", async (_req, res) => {
    const cfg = await requireConfig(db, env);
    const solutions = await solutionsFrom(cfg);
    const rows = await db.select().from(products).orderBy(asc(products.sortOrder), asc(products.name));
    ok(res, {
      solutions: solutions.map((s) => ({
        id: s.id,
        name: s.name,
        icon: lucideKebab(s.iconName),
        hasGraphic: Boolean(s.graphicUrl),
      })),
      products: rows.map((p) => ({
        slug: p.slug,
        name: p.name,
        family: p.family,
        moduleLabel: p.moduleLabel,
        icon: p.icon,
        iconColor: p.iconColor,
        image: p.image,
        match: matchSolution(p, solutions),
      })),
    });
  });

  /**
   * Copies the paired CriteriaIQ solutions' pictures: the graphic (as the DemoIQ image) when there is
   * one, else the icon in CriteriaIQ's blue (clearing any image, so the icon shows). Each change is a content version that
   * can be restored like any admin edit.
   */
  router.post("/icons", async (req, res) => {
    const { pairs } = parseBody(copyBody, req.body);
    const cfg = await requireConfig(db, env);
    const solutions = new Map((await solutionsFrom(cfg)).map((s) => [s.id, s]));
    const updated: { slug: string; from: "graphic" | "icon" }[] = [];
    const skipped: { slug: string; reason: string }[] = [];

    for (const { productSlug, solutionId } of pairs) {
      const solution = solutions.get(solutionId);
      if (!solution) {
        skipped.push({ slug: productSlug, reason: "That CriteriaIQ solution is no longer active." });
        continue;
      }
      let values: { image: string } | { icon: string; iconColor: string; image: null };
      let from: "graphic" | "icon";
      try {
        const icon = lucideKebab(solution.iconName);
        if (solution.graphicUrl) {
          values = { image: await fetchSolutionGraphic(cfg, solution.graphicUrl) };
          from = "graphic";
        } else if (icon) {
          values = { icon, iconColor: CRITERIAIQ_ICON_COLOR, image: null };
          from = "icon";
        } else {
          skipped.push({ slug: productSlug, reason: `“${solution.name}” has no graphic or icon in CriteriaIQ.` });
          continue;
        }
      } catch (err) {
        skipped.push({ slug: productSlug, reason: err instanceof CriteriaIqError ? err.message : "The download failed." });
        continue;
      }
      const done = await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(products).where(eq(products.slug, productSlug)).limit(1);
        if (!existing) return false;
        await ensureBaseline(tx, "product", existing, "slug");
        const [row] = await tx
          .update(products)
          .set({ ...values, updatedBy: req.user!.id, updatedAt: new Date() })
          .where(eq(products.slug, productSlug))
          .returning();
        await recordVersion(tx, req, "product", row!, "icon-from-criteriaiq", "slug");
        return true;
      });
      if (done) updated.push({ slug: productSlug, from });
      else skipped.push({ slug: productSlug, reason: "That DemoIQ solution no longer exists." });
    }
    await auditFromRequest(db, req, {
      action: "criteriaiq.copy_icons",
      targetType: "product",
      detail: { updated: updated.map((u) => u.slug), skipped: skipped.length },
    });
    ok(res, { updated, skipped });
  });

  return router;
}
