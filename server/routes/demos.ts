import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { completeDemoBody, createDemoBody, criteriaIqRequestBody, updateDemoBody } from "@shared/demo";
import { roleAtLeast } from "@shared/roles";
import { demoSessions, demoSteps, discoveryQuestions, pains, personas, products, type DemoSession } from "@shared/schema";
import { requireAuth } from "../auth/middleware";
import type { Db } from "../db";
import type { Env } from "../env";
import {
  CriteriaIqError,
  getCriteriaIqOptions,
  loadCriteriaIqConfig,
  requestPocInCriteriaIq,
  type CriteriaIqConfig,
} from "../integrations/criteriaiq";
import { loadImpactIqConfig, logDemoToImpactIq } from "../integrations/impactiq";
import { auditFromRequest } from "../lib/audit";
import { HttpError, ok, parseBody } from "../lib/http";

const MAX_RESCUE_QUERIES = 200;
const idParam = z.string().uuid();

export function demosRouter(db: Db, env: Env): Router {
  const router = Router();
  router.use(requireAuth);

  /** Loads a demo the caller may see: their own, or any demo for an admin. */
  async function loadDemo(req: Request): Promise<DemoSession> {
    const id = idParam.parse(req.params.id);
    const [row] = await db.select().from(demoSessions).where(eq(demoSessions.id, id)).limit(1);
    if (!row || (row.userId !== req.user!.id && !roleAtLeast(req.user!.role, "admin"))) {
      throw new HttpError(404, "not_found", "Demo not found");
    }
    return row;
  }

  function assertOwnerAndOpen(req: Request, demo: DemoSession): void {
    if (demo.userId !== req.user!.id) throw new HttpError(403, "forbidden", "Only the presenter can change this demo");
    if (demo.status !== "in_progress") throw new HttpError(409, "demo_closed", "This demo has already ended");
  }

  async function assertKnown(painSlug: string | null | undefined, personaSlugs: string[] | undefined): Promise<void> {
    if (painSlug) {
      const [p] = await db.select({ slug: pains.slug }).from(pains).where(eq(pains.slug, painSlug)).limit(1);
      if (!p) throw new HttpError(400, "unknown_pain", `Unknown pain "${painSlug}"`);
    }
    if (personaSlugs?.length) {
      const found = await db.select({ slug: personas.slug }).from(personas).where(inArray(personas.slug, personaSlugs));
      const missing = personaSlugs.filter((s) => !found.some((f) => f.slug === s));
      if (missing.length) throw new HttpError(400, "unknown_persona", `Unknown personas: ${missing.join(", ")}`);
    }
  }

  /** Ids sent by the client must belong to this demo's product. */
  async function assertProductIds(productSlug: string, stepIds: string[], questionIds: string[]): Promise<void> {
    if (stepIds.length) {
      const found = await db
        .select({ id: demoSteps.id })
        .from(demoSteps)
        .where(and(eq(demoSteps.productSlug, productSlug), inArray(demoSteps.id, stepIds)));
      if (found.length !== new Set(stepIds).size) throw new HttpError(400, "unknown_step", "A step does not belong to this product");
    }
    if (questionIds.length) {
      const found = await db
        .select({ id: discoveryQuestions.id })
        .from(discoveryQuestions)
        .where(and(eq(discoveryQuestions.productSlug, productSlug), inArray(discoveryQuestions.id, questionIds)));
      if (found.length !== new Set(questionIds).size) {
        throw new HttpError(400, "unknown_question", "A discovery question does not belong to this product");
      }
    }
  }

  router.get("/", async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(100).default(20).parse(req.query.limit);
    const rows = await db
      .select({
        id: demoSessions.id,
        productSlug: demoSessions.productSlug,
        productName: products.name,
        prospectName: demoSessions.prospectName,
        status: demoSessions.status,
        nextStep: demoSessions.nextStep,
        startedAt: demoSessions.startedAt,
        endedAt: demoSessions.endedAt,
        createdAt: demoSessions.createdAt,
        updatedAt: demoSessions.updatedAt,
      })
      .from(demoSessions)
      .innerJoin(products, eq(products.slug, demoSessions.productSlug))
      .where(eq(demoSessions.userId, req.user!.id))
      .orderBy(desc(demoSessions.updatedAt))
      .limit(limit);
    ok(res, rows);
  });

  router.post("/", async (req, res) => {
    const body = parseBody(createDemoBody, req.body);
    const [product] = await db
      .select({ slug: products.slug })
      .from(products)
      .where(and(eq(products.slug, body.productSlug), eq(products.status, "published")))
      .limit(1);
    if (!product) throw new HttpError(400, "unknown_product", `Unknown product "${body.productSlug}"`);
    await assertKnown(body.painSlug, body.personaSlugs);
    const [created] = await db
      .insert(demoSessions)
      .values({ userId: req.user!.id, ...body, personaSlugs: [...new Set(body.personaSlugs)] })
      .returning();
    ok(res, created, 201);
  });

  router.get("/:id", async (req, res) => {
    ok(res, await loadDemo(req));
  });

  router.patch("/:id", async (req, res) => {
    const demo = await loadDemo(req);
    assertOwnerAndOpen(req, demo);
    const body = parseBody(updateDemoBody, req.body);
    await assertKnown(body.painSlug, body.personaSlugs);
    await assertProductIds(
      demo.productSlug,
      [...Object.keys(body.stepSeconds ?? {}), ...Object.keys(body.stepNotes ?? {}), ...(body.skippedStepIds ?? [])],
      Object.keys(body.discoveryAnswers ?? {}),
    );

    const { rescueQuery, started, ...fields } = body;
    const [updated] = await db
      .update(demoSessions)
      .set({
        ...fields,
        ...(fields.personaSlugs && { personaSlugs: [...new Set(fields.personaSlugs)] }),
        ...(fields.skippedStepIds && { skippedStepIds: [...new Set(fields.skippedStepIds)] }),
        ...(started && !demo.startedAt && { startedAt: new Date() }),
        ...(rescueQuery && {
          // Append in SQL so two quick autosaves can't drop each other's queries; keep the newest N.
          rescueQueries: sql`(
            select coalesce(jsonb_agg(q order by ord), '[]'::jsonb) from (
              select q, ord from jsonb_array_elements(${demoSessions.rescueQueries} || ${JSON.stringify([
                { ...rescueQuery, at: new Date().toISOString() },
              ])}::jsonb) with ordinality as t(q, ord)
              order by ord desc limit ${MAX_RESCUE_QUERIES}
            ) recent
          )`,
        }),
        updatedAt: new Date(),
      })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress")))
      .returning();
    if (!updated) throw new HttpError(409, "demo_closed", "This demo has already ended");
    ok(res, updated);
  });

  router.post("/:id/complete", async (req, res) => {
    const demo = await loadDemo(req);
    assertOwnerAndOpen(req, demo);
    const body = parseBody(completeDemoBody, req.body);
    const now = new Date();
    const impactiq = await loadImpactIqConfig(db, env);
    const [updated] = await db
      .update(demoSessions)
      .set({ ...body, status: "completed", startedAt: demo.startedAt ?? now, endedAt: now, updatedAt: now, impactiqStatus: impactiq ? "pending" : null })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress")))
      .returning();
    if (!updated) throw new HttpError(409, "demo_closed", "This demo has already ended");
    await auditFromRequest(db, req, { action: "demo.complete", targetType: "demo", targetId: demo.id, detail: { product: demo.productSlug } });
    ok(res, updated);
    // Logged after the response so finishing a demo never waits on ImpactIQ; the page polls the status.
    if (impactiq) void logDemoToImpactIq(db, env, demo.id);
  });

  /** Sends a finished demo to ImpactIQ again, after a failure. Safe to repeat: ImpactIQ dedupes on the demo id. */
  router.post("/:id/impactiq", async (req, res) => {
    const demo = await loadDemo(req);
    if (demo.status !== "completed") throw new HttpError(409, "demo_not_completed", "Only a finished demo can be logged to ImpactIQ");
    if (demo.impactiqStatus === "pending") throw new HttpError(409, "impactiq_pending", "This demo is being logged to ImpactIQ right now");
    if (!(await loadImpactIqConfig(db, env)))
      throw new HttpError(400, "impactiq_not_configured", "ImpactIQ isn't set up. An admin adds it under Admin → Integrations.");
    const updated = await logDemoToImpactIq(db, env, demo.id);
    await auditFromRequest(db, req, {
      action: "demo.impactiq_log",
      targetType: "demo",
      targetId: demo.id,
      detail: { status: updated?.impactiqStatus ?? null },
    });
    ok(res, updated);
  });

  /** A finished demo of the caller's own, with CriteriaIQ set up, for a POC request. */
  async function loadForCriteriaIq(req: Request): Promise<{ demo: DemoSession; cfg: CriteriaIqConfig | null }> {
    const demo = await loadDemo(req);
    if (demo.userId !== req.user!.id) throw new HttpError(403, "forbidden", "Only the presenter can request a POC for this demo");
    if (demo.status !== "completed") throw new HttpError(409, "demo_not_completed", "Finish the demo first");
    return { demo, cfg: await loadCriteriaIqConfig(db, env) };
  }

  function criteriaIqFailure(err: unknown): never {
    if (err instanceof CriteriaIqError) throw new HttpError(502, err.config ? "criteriaiq_config" : "criteriaiq_refused", err.message);
    throw err;
  }

  /** What the POC request form picks from: CriteriaIQ's solutions, and accounts matching ?account=. */
  router.get("/:id/criteriaiq/options", async (req, res) => {
    const { cfg } = await loadForCriteriaIq(req);
    if (!cfg) {
      ok(res, { configured: false, accounts: [], solutions: [] });
      return;
    }
    const account = typeof req.query.account === "string" ? req.query.account.slice(0, 200) : "";
    try {
      ok(res, { configured: true, ...(await getCriteriaIqOptions(cfg, account)) });
    } catch (err) {
      criteriaIqFailure(err);
    }
  });

  /** Files a CriteriaIQ evaluation request for the presenter. CriteriaIQ dedupes on the demo id. */
  router.post("/:id/criteriaiq", async (req, res) => {
    const { demo, cfg } = await loadForCriteriaIq(req);
    if (!cfg) throw new HttpError(400, "criteriaiq_not_configured", "CriteriaIQ isn't set up. An admin adds it under Admin → Integrations.");
    if (demo.criteriaiqRequestId) throw new HttpError(409, "criteriaiq_already_requested", "A POC was already requested for this demo");
    const body = parseBody(criteriaIqRequestBody, req.body);
    let updated: DemoSession;
    try {
      updated = await requestPocInCriteriaIq(db, cfg, demo, body);
    } catch (err) {
      await auditFromRequest(db, req, { action: "demo.criteriaiq_request", targetType: "demo", targetId: demo.id, detail: { ok: false } });
      criteriaIqFailure(err);
    }
    await auditFromRequest(db, req, {
      action: "demo.criteriaiq_request",
      targetType: "demo",
      targetId: demo.id,
      detail: { ok: true, requestId: updated.criteriaiqRequestId, customerId: body.customerId },
    });
    ok(res, updated);
  });

  router.post("/:id/abandon", async (req, res) => {
    const demo = await loadDemo(req);
    assertOwnerAndOpen(req, demo);
    const [updated] = await db
      .update(demoSessions)
      .set({ status: "abandoned", endedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress")))
      .returning();
    if (!updated) throw new HttpError(409, "demo_closed", "This demo has already ended");
    ok(res, updated);
  });

  return router;
}
