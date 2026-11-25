import { and, asc, eq, max, ne } from "drizzle-orm";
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
import {
  existingFor,
  importItems,
  importName,
  importSlug,
  isImportRef,
  type ImportItem,
} from "../integrations/criteriaiq-import";
import { auditFromRequest } from "../lib/audit";
import { HttpError, ok, parseBody } from "../lib/http";
import type { CriteriaIqSolution } from "../integrations/criteriaiq";
import { ensureBaseline, recordVersion } from "./admin-content";

/** CriteriaIQ draws a solution's icon in its primary blue; DemoIQ's matching swatch. */
const CRITERIAIQ_ICON_COLOR = ICON_COLORS[0];

const copyBody = z.object({
  pairs: z
    .array(z.object({ productSlug: z.string().min(1).max(200), solutionId: z.number().int().positive() }))
    .min(1)
    .max(200),
});

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const importBody = z
  .object({
    items: z
      .array(z.object({ ref: z.string().refine(isImportRef, "Unknown CriteriaIQ item"), target: z.union([z.literal("new"), slug]) }))
      .min(1)
      .max(500),
  })
  .superRefine(({ items }, ctx) => {
    const refs = new Set<string>();
    const targets = new Set<string>();
    for (const [i, { ref, target }] of items.entries()) {
      if (refs.has(ref)) ctx.addIssue({ code: "custom", path: ["items", i, "ref"], message: "Each CriteriaIQ item can be imported once" });
      if (target !== "new" && targets.has(target)) {
        ctx.addIssue({ code: "custom", path: ["items", i, "target"], message: "Each DemoIQ solution can match one CriteriaIQ item" });
      }
      refs.add(ref);
      if (target !== "new") targets.add(target);
    }
  });

type Picture = { image: string } | { icon: string; iconColor: string; image: null };

/** How CriteriaIQ draws a solution, as DemoIQ values: its graphic when it has one, else its icon in CriteriaIQ's blue. */
async function pictureOf(cfg: CriteriaIqConfig, solution: CriteriaIqSolution): Promise<{ picture: Picture | null; problem?: string }> {
  const icon = lucideKebab(solution.iconName);
  if (solution.graphicUrl) {
    try {
      return { picture: { image: await fetchSolutionGraphic(cfg, solution.graphicUrl) } };
    } catch (err) {
      const problem = err instanceof CriteriaIqError ? err.message : "The download failed.";
      return icon ? { picture: { icon, iconColor: CRITERIAIQ_ICON_COLOR, image: null }, problem } : { picture: null, problem };
    }
  }
  if (icon) return { picture: { icon, iconColor: CRITERIAIQ_ICON_COLOR, image: null } };
  return { picture: null };
}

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

  /** What CriteriaIQ has to import, each next to the DemoIQ solution it already is (if any). */
  router.get("/import", async (_req, res) => {
    const cfg = await requireConfig(db, env);
    const solutions = await solutionsFrom(cfg);
    const rows = await db.select().from(products).orderBy(asc(products.sortOrder), asc(products.name));
    const byId = new Map(solutions.map((s) => [s.id, s]));
    ok(res, {
      items: importItems(solutions).map((item) => {
        const s = byId.get(item.solutionId)!;
        return { ...item, icon: lucideKebab(s.iconName), hasGraphic: Boolean(s.graphicUrl), match: existingFor(item, rows) };
      }),
      products: rows.map((p) => ({
        slug: p.slug,
        name: p.name,
        family: p.family,
        moduleLabel: p.moduleLabel,
        icon: p.icon,
        iconColor: p.iconColor,
        image: p.image,
        status: p.status,
        criteriaiqRef: p.criteriaiqRef,
      })),
    });
  });

  /**
   * Imports the chosen items: "new" adds a draft DemoIQ solution (no demo steps yet), a slug links
   * that DemoIQ solution to the item. Either way it takes the CriteriaIQ solution's picture, and an
   * empty tagline takes the CriteriaIQ description. Names of existing solutions are left alone.
   */
  router.post("/import", async (req, res) => {
    const { items: chosen } = parseBody(importBody, req.body);
    const cfg = await requireConfig(db, env);
    const solutions = await solutionsFrom(cfg);
    const bySolution = new Map(solutions.map((s) => [s.id, s]));
    const available = new Map(importItems(solutions).map((i) => [i.ref, i]));
    const pictures = new Map<number, Awaited<ReturnType<typeof pictureOf>>>();
    const created: { slug: string; ref: string }[] = [];
    const updated: { slug: string; ref: string }[] = [];
    const skipped: { ref: string; reason: string }[] = [];
    const notes: { ref: string; note: string }[] = [];

    for (const { ref, target } of chosen) {
      const item: ImportItem | undefined = available.get(ref);
      if (!item) {
        skipped.push({ ref, reason: "CriteriaIQ no longer lists it." });
        continue;
      }
      if (!pictures.has(item.solutionId)) pictures.set(item.solutionId, await pictureOf(cfg, bySolution.get(item.solutionId)!));
      const { picture, problem } = pictures.get(item.solutionId)!;
      if (problem) notes.push({ ref, note: `Picture: ${problem}` });

      const outcome = await db.transaction(async (tx) => {
        const [linked] = await tx.select().from(products).where(eq(products.criteriaiqRef, ref)).limit(1);
        const slugToUpdate = target === "new" ? linked?.slug : target;
        if (!slugToUpdate) {
          const taken = new Set((await tx.select({ slug: products.slug }).from(products)).map((r) => r.slug));
          const [{ top } = { top: null }] = await tx.select({ top: max(products.sortOrder) }).from(products);
          const [row] = await tx
            .insert(products)
            .values({
              slug: importSlug(item, taken),
              name: importName(item),
              tagline: item.description ?? "",
              family: item.family,
              moduleLabel: item.moduleLabel,
              ...(picture ?? {}),
              sortOrder: (top ?? -1) + 1,
              criteriaiqRef: ref,
              status: "draft",
              ownerId: req.user!.id,
              updatedBy: req.user!.id,
            })
            .returning();
          await recordVersion(tx, req, "product", row!, "import-from-criteriaiq", "slug");
          return { kind: "created" as const, slug: row!.slug };
        }
        const [existing] = await tx.select().from(products).where(eq(products.slug, slugToUpdate)).limit(1);
        if (!existing) return { kind: "skipped" as const, reason: "That DemoIQ solution no longer exists." };
        if (existing.criteriaiqRef && existing.criteriaiqRef !== ref) {
          return { kind: "skipped" as const, reason: `“${existing.name}” is already linked to another CriteriaIQ item.` };
        }
        await ensureBaseline(tx, "product", existing, "slug");
        // Only one DemoIQ solution can stand for a CriteriaIQ item: unlink whichever had it before.
        await tx
          .update(products)
          .set({ criteriaiqRef: null })
          .where(and(eq(products.criteriaiqRef, ref), ne(products.slug, existing.slug)));
        const [row] = await tx
          .update(products)
          .set({
            ...(picture ?? {}),
            ...(existing.tagline.trim() || !item.description ? {} : { tagline: item.description }),
            criteriaiqRef: ref,
            updatedBy: req.user!.id,
            updatedAt: new Date(),
          })
          .where(eq(products.slug, existing.slug))
          .returning();
        await recordVersion(tx, req, "product", row!, "import-from-criteriaiq", "slug");
        return { kind: "updated" as const, slug: row!.slug };
      });
      if (outcome.kind === "skipped") skipped.push({ ref, reason: outcome.reason });
      else (outcome.kind === "created" ? created : updated).push({ ref, slug: outcome.slug });
    }
    await auditFromRequest(db, req, {
      action: "criteriaiq.import",
      targetType: "product",
      detail: { created: created.map((c) => c.slug), updated: updated.map((u) => u.slug), skipped: skipped.length },
    });
    ok(res, { created, updated, skipped, notes });
  });

  return router;
}
