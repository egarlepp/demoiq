import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { completeDemoBody, createDemoBody, criteriaIqRequestBody, updateDemoBody } from "@shared/demo";
import { roleAtLeast } from "@shared/roles";
import {
  demoEvents,
  demoSessions,
  demoSteps,
  discoveryQuestions,
  pains,
  personas,
  products,
  type DemoEventDetail,
  type DemoEventKind,
  type DemoSession,
} from "@shared/schema";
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
import { demoTypesFor, loadImpactIqConfig, logDemoToImpactIq } from "../integrations/impactiq";
import { auditFromRequest } from "../lib/audit";
import { contentStatusesFor, demoPlanInput, loadDemoPackage } from "../lib/demo-package";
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

  /** Ids sent by the client must belong to one of this demo's solutions. */
  async function assertProductIds(productSlugs: string[], stepIds: string[], questionIds: string[]): Promise<void> {
    if (stepIds.length) {
      const found = await db
        .select({ id: demoSteps.id })
        .from(demoSteps)
        .where(and(inArray(demoSteps.productSlug, productSlugs), inArray(demoSteps.id, stepIds)));
      if (found.length !== new Set(stepIds).size) throw new HttpError(400, "unknown_step", "A step does not belong to this solution");
    }
    if (questionIds.length) {
      const found = await db
        .select({ id: discoveryQuestions.id })
        .from(discoveryQuestions)
        .where(and(inArray(discoveryQuestions.productSlug, productSlugs), inArray(discoveryQuestions.id, questionIds)));
      if (found.length !== new Set(questionIds).size) {
        throw new HttpError(400, "unknown_question", "A discovery question does not belong to this solution");
      }
    }
  }

  /** The demo's planned steps, in the order the presenter sees them, so step indexes line up with the screen. */
  async function planSteps(req: Request, demo: DemoSession): Promise<{ id: string; title: string }[]> {
    const { productSlugs, meetingMinutes } = demoPlanInput(demo);
    const pkg = await loadDemoPackage(db, productSlugs, meetingMinutes, contentStatusesFor(req.user!.role));
    return (pkg?.steps ?? []).map((s) => ({ id: s.id, title: s.title }));
  }

  async function recordEvent(
    demoId: string,
    kind: DemoEventKind,
    fields: { step?: { id: string; title: string; index: number }; detail?: DemoEventDetail } = {},
  ): Promise<void> {
    await db.insert(demoEvents).values({
      demoId,
      kind,
      stepId: fields.step?.id ?? null,
      stepIndex: fields.step?.index ?? null,
      stepTitle: fields.step?.title ?? null,
      detail: fields.detail ?? {},
    });
  }

  /** Seconds of a pause still open, folded in when the demo resumes or ends. */
  const openPauseSeconds = (demo: DemoSession, now: Date): number =>
    demo.pausedAt ? Math.max(0, Math.round((now.getTime() - demo.pausedAt.getTime()) / 1000)) : 0;

  /**
   * The demo types setup offers: the signed-in presenter's Demo Subtypes in ImpactIQ.
   * `source` is null when ImpactIQ isn't set up, and setup hides the question.
   */
  router.get("/demo-types", async (req, res) => {
    const cfg = await loadImpactIqConfig(db, env);
    if (!cfg) return ok(res, { source: null, types: [], note: null });
    const { types, note } = await demoTypesFor(cfg, req.user!.email);
    ok(res, { source: "impactiq", types, note });
  });

  router.get("/", async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(100).default(20).parse(req.query.limit);
    const rows = await db
      .select({
        id: demoSessions.id,
        productSlug: demoSessions.productSlug,
        productSlugs: demoSessions.productSlugs,
        productName: products.name,
        productIcon: products.icon,
        productIconColor: products.iconColor,
        productImage: products.image,
        prospectName: demoSessions.prospectName,
        status: demoSessions.status,
        nextStep: demoSessions.nextStep,
        startedAt: demoSessions.startedAt,
        endedAt: demoSessions.endedAt,
        pausedSeconds: demoSessions.pausedSeconds,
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
    const found = await db
      .select({ slug: products.slug })
      .from(products)
      .where(and(inArray(products.slug, body.productSlugs), eq(products.status, "published")));
    const missing = body.productSlugs.filter((s) => !found.some((f) => f.slug === s));
    if (missing.length) throw new HttpError(400, "unknown_product", `Unknown solution: ${missing.join(", ")}`);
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
      demoPlanInput(demo).productSlugs,
      [...Object.keys(body.stepSeconds ?? {}), ...Object.keys(body.stepNotes ?? {}), ...(body.skippedStepIds ?? [])],
      Object.keys(body.discoveryAnswers ?? {}),
    );

    const stepChanged = body.currentStepIndex !== undefined && body.currentStepIndex !== demo.currentStepIndex;
    if (stepChanged && demo.pausedAt) throw new HttpError(409, "demo_paused", "Resume the demo before moving to another step");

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

    const startedNow = Boolean(started && !demo.startedAt);
    if (startedNow || stepChanged) {
      const steps = await planSteps(req, demo);
      const at = (i: number) => (steps[i] ? { id: steps[i].id, title: steps[i].title, index: i } : undefined);
      if (startedNow) await recordEvent(demo.id, "started", { step: at(updated.currentStepIndex) });
      if (stepChanged) {
        const from = steps[demo.currentStepIndex];
        await recordEvent(demo.id, "step", {
          step: at(updated.currentStepIndex),
          detail: {
            fromStepIndex: demo.currentStepIndex,
            ...(from && { fromStepTitle: from.title, skippedFrom: updated.skippedStepIds.includes(from.id) }),
          },
        });
      }
    }
    ok(res, updated);
  });

  /** Stops the demo clock. Server-timed, so the paused time is right even if the page is closed meanwhile. */
  router.post("/:id/pause", async (req, res) => {
    const demo = await loadDemo(req);
    assertOwnerAndOpen(req, demo);
    if (demo.pausedAt) {
      ok(res, demo);
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(demoSessions)
      .set({ pausedAt: now, pauseCount: sql`${demoSessions.pauseCount} + 1`, updatedAt: now })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress"), isNull(demoSessions.pausedAt)))
      .returning();
    if (!updated) {
      ok(res, await loadDemo(req));
      return;
    }
    const steps = await planSteps(req, demo);
    const step = steps[demo.currentStepIndex];
    await recordEvent(demo.id, "paused", { step: step && { ...step, index: demo.currentStepIndex } });
    ok(res, updated);
  });

  router.post("/:id/resume", async (req, res) => {
    const demo = await loadDemo(req);
    assertOwnerAndOpen(req, demo);
    if (!demo.pausedAt) {
      ok(res, demo);
      return;
    }
    const now = new Date();
    const seconds = openPauseSeconds(demo, now);
    const [updated] = await db
      .update(demoSessions)
      .set({ pausedAt: null, pausedSeconds: sql`${demoSessions.pausedSeconds} + ${seconds}`, updatedAt: now })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress"), isNotNull(demoSessions.pausedAt)))
      .returning();
    if (!updated) {
      ok(res, await loadDemo(req));
      return;
    }
    const steps = await planSteps(req, demo);
    const step = steps[demo.currentStepIndex];
    await recordEvent(demo.id, "resumed", { step: step && { ...step, index: demo.currentStepIndex }, detail: { pausedSeconds: seconds } });
    ok(res, updated);
  });

  /** The demo's audit trail, oldest first. */
  router.get("/:id/events", async (req, res) => {
    const demo = await loadDemo(req);
    const rows = await db.select().from(demoEvents).where(eq(demoEvents.demoId, demo.id)).orderBy(asc(demoEvents.at), asc(demoEvents.id));
    ok(res, rows);
  });

  router.post("/:id/complete", async (req, res) => {
    const demo = await loadDemo(req);
    assertOwnerAndOpen(req, demo);
    const body = parseBody(completeDemoBody, req.body);
    const now = new Date();
    const impactiq = await loadImpactIqConfig(db, env);
    const [updated] = await db
      .update(demoSessions)
      .set({
        ...body,
        status: "completed",
        startedAt: demo.startedAt ?? now,
        endedAt: now,
        pausedAt: null,
        pausedSeconds: demo.pausedSeconds + openPauseSeconds(demo, now),
        updatedAt: now,
        impactiqStatus: impactiq ? "pending" : null,
      })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress")))
      .returning();
    if (!updated) throw new HttpError(409, "demo_closed", "This demo has already ended");
    await recordEvent(demo.id, "completed", demo.pausedAt ? { detail: { pausedSeconds: openPauseSeconds(demo, now) } } : {});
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
    const now = new Date();
    const [updated] = await db
      .update(demoSessions)
      .set({ status: "abandoned", endedAt: now, pausedAt: null, pausedSeconds: demo.pausedSeconds + openPauseSeconds(demo, now), updatedAt: now })
      .where(and(eq(demoSessions.id, demo.id), eq(demoSessions.status, "in_progress")))
      .returning();
    if (!updated) throw new HttpError(409, "demo_closed", "This demo has already ended");
    await recordEvent(demo.id, "abandoned");
    ok(res, updated);
  });

  return router;
}
