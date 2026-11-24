/**
 * Logs a finished demo to ImpactIQ, which logs it to the CRM. ImpactIQ's Activity Log API
 * (POST /api/v1/activities/log, an App Admin's activities:log key) puts a DRAFT activity on
 * the presenter's own ImpactIQ list, matched by email. The presenter links the CRM record and
 * approves it there; only then does ImpactIQ write it to the CRM.
 *
 * The demo id is sent as the activity's externalRef, so a retry never logs the demo twice.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { expectedOutcomeLabel } from "@shared/demo";
import { buildDemoSummary, type SummaryInput } from "@shared/demo-summary";
import { demoSessions, demoSteps, discoveryQuestions, pains, personas, products, users, type DemoSession } from "@shared/schema";
import type { Db } from "../db";
import type { Env } from "../env";
import { readSetting } from "../lib/settings";

export interface ImpactIqConfig {
  baseUrl: string;
  apiKey: string;
  activityType: string;
}

export const DEFAULT_ACTIVITY_TYPE = "Demo";
const TIMEOUT_MS = 20_000;
const NOTES_MAX = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export class ImpactIqError extends Error {
  constructor(
    message: string,
    /** True when the saved settings are wrong (URL, key), not the demo. */
    readonly config = false,
  ) {
    super(message);
  }
}

/** The saved ImpactIQ settings, or null when the URL or key is missing. */
export async function loadImpactIqConfig(db: Db, env: Env): Promise<ImpactIqConfig | null> {
  const baseUrl = await readSetting(db, "impactiq.baseUrl", env.ENCRYPTION_KEY);
  const apiKey = await readSetting(db, "impactiq.apiKey", env.ENCRYPTION_KEY);
  if (!baseUrl || !apiKey) return null;
  const activityType = (await readSetting(db, "impactiq.activityType", env.ENCRYPTION_KEY)) || DEFAULT_ACTIVITY_TYPE;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey, activityType };
}

export interface ActivityLogBody {
  ownerEmail: string;
  activityType: string;
  title: string;
  startDatetime: string;
  endDatetime: string;
  notes: string;
  externalRef: string;
  /** The demo type, sent as the activity's Subtype (ImpactIQ 1.482+; older versions ignore it). */
  subtype?: string;
}

export interface ActivityLogResult {
  activityId: string;
  status: string;
  url: string | null;
  deduped: boolean;
}

interface Envelope {
  data?: { activityId?: string; status?: string; url?: string | null; deduped?: boolean } | null;
  error?: string | null;
  meta?: { issues?: { path: string; message: string }[] };
}

/** What each ImpactIQ error means for the person reading it in DemoIQ. */
function describe(status: number, error: string | null | undefined, body: Partial<ActivityLogBody>): ImpactIqError {
  switch (error) {
    case "errors.apikey.missing":
    case "errors.apikey.invalid":
      return new ImpactIqError("ImpactIQ refused the API key. Check it under Admin → Integrations.", true);
    case "errors.apikey.wrong_scope":
      return new ImpactIqError("The ImpactIQ key needs the activities:log scope. Create one in ImpactIQ under My Settings → API Keys.", true);
    case "errors.forbidden":
      return new ImpactIqError("The ImpactIQ key's owner is no longer an ImpactIQ App Admin.", true);
    case "errors.must_change_password":
      return new ImpactIqError("The ImpactIQ key's owner has to change their ImpactIQ password first.", true);
    case "errors.rate_limited":
      return new ImpactIqError("ImpactIQ's rate limit was reached. Try again in a minute.");
    case "errors.activity_log.user_not_found":
      return new ImpactIqError(`ImpactIQ has no user with the email ${body.ownerEmail ?? "on this account"}.`);
    case "errors.activity_log.user_disabled":
      return new ImpactIqError(`The ImpactIQ account for ${body.ownerEmail ?? "this user"} is disabled.`);
    case "errors.activity_log.no_team":
      return new ImpactIqError("This user isn't on an active ImpactIQ team.");
    case "errors.activity_log.type_not_found":
      return new ImpactIqError(
        `The user's ImpactIQ team has no "${body.activityType ?? DEFAULT_ACTIVITY_TYPE}" activity type. Change the type under Admin → Integrations.`,
        true,
      );
    case "errors.activity_log.ref_in_use":
      return new ImpactIqError("ImpactIQ already has this demo logged for someone else.");
    case "errors.activity_log.invalid_request":
      return new ImpactIqError("ImpactIQ refused the activity as invalid.");
  }
  if (status === 404) return new ImpactIqError("This ImpactIQ doesn't have the Activity Log API yet (it needs version 1.481 or later).", true);
  return new ImpactIqError(`ImpactIQ returned ${status}.`);
}

async function post(cfg: ImpactIqConfig, body: unknown): Promise<{ status: number; json: Envelope }> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/api/v1/activities/log`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new ImpactIqError(
      err instanceof Error && err.name === "TimeoutError" ? "ImpactIQ took too long to answer." : "Couldn't reach ImpactIQ. Check the URL.",
      true,
    );
  }
  const json = (await res.json().catch(() => ({}))) as Envelope;
  return { status: res.status, json };
}

export async function logActivity(cfg: ImpactIqConfig, body: ActivityLogBody): Promise<ActivityLogResult> {
  const { status, json } = await post(cfg, body);
  if ((status === 200 || status === 201) && json.data?.activityId) {
    return { activityId: json.data.activityId, status: json.data.status ?? "draft", url: json.data.url ?? null, deduped: Boolean(json.data.deduped) };
  }
  throw describe(status, json.error, body);
}

/**
 * Checks the URL and key without logging anything: the key is checked before the body, so an
 * empty body comes back as invalid_request when the key is good.
 */
export async function testImpactIq(cfg: ImpactIqConfig): Promise<void> {
  const { status, json } = await post(cfg, {});
  if (status === 400 && json.error === "errors.activity_log.invalid_request") return;
  throw describe(status, json.error, {});
}

export interface DemoTypes {
  /** The presenter's Demo Subtypes in ImpactIQ's order; empty when there are none to offer. */
  types: string[];
  /** Why there are none, in words for the presenter; null when the list came back fine. */
  note: string | null;
}

const TYPES_TTL_MS = 5 * 60_000;
const typesCache = new Map<string, { at: number; value: DemoTypes }>();

/** Forgets cached demo types, e.g. after the ImpactIQ settings change. */
export function clearDemoTypesCache(): void {
  typesCache.clear();
}

/**
 * The Demo Subtypes ImpactIQ offers this presenter (GET /api/v1/activities/subtypes, ImpactIQ
 * 1.482+), cached for five minutes per person. Never throws: setup must work without ImpactIQ.
 */
export async function demoTypesFor(cfg: ImpactIqConfig, email: string): Promise<DemoTypes> {
  const key = `${cfg.baseUrl}|${cfg.activityType}|${email.toLowerCase()}`;
  const hit = typesCache.get(key);
  if (hit && Date.now() - hit.at < TYPES_TTL_MS) return hit.value;

  let value: DemoTypes;
  try {
    const qs = new URLSearchParams({ ownerEmail: email.toLowerCase(), activityType: cfg.activityType });
    const res = await fetch(`${cfg.baseUrl}/api/v1/activities/subtypes?${qs}`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as {
      data?: { subtypesEnabled?: boolean; subtypes?: { name?: unknown }[] } | null;
      error?: string | null;
    };
    if (res.ok && json.data) {
      const types = (json.data.subtypes ?? []).map((t) => t.name).filter((n): n is string => typeof n === "string" && n.trim() !== "");
      value = {
        types,
        note: types.length
          ? null
          : json.data.subtypesEnabled
            ? `Your ImpactIQ team has no ${cfg.activityType} subtypes yet.`
            : "Your ImpactIQ team doesn't use subtypes.",
      };
    } else if (res.status === 404) {
      value = { types: [], note: "This ImpactIQ can't list demo types yet (it needs version 1.482 or later)." };
    } else {
      value = { types: [], note: describe(res.status, json.error, { ownerEmail: email, activityType: cfg.activityType }).message };
    }
  } catch (err) {
    value = {
      types: [],
      note: err instanceof Error && err.name === "TimeoutError" ? "ImpactIQ took too long to answer." : "Couldn't reach ImpactIQ.",
    };
    // Don't cache a network failure for the full five minutes.
    typesCache.set(key, { at: Date.now() - TYPES_TTL_MS + 30_000, value });
    return value;
  }
  typesCache.set(key, { at: Date.now(), value });
  return value;
}

/** The activity ImpactIQ gets for a finished demo. */
export async function activityForDemo(db: Db, demo: DemoSession, activityType: string): Promise<ActivityLogBody> {
  const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.id, demo.userId)).limit(1);
  const [product] = await db.select().from(products).where(eq(products.slug, demo.productSlug)).limit(1);
  if (!owner || !product) throw new ImpactIqError("This demo's presenter or solution no longer exists.");
  const productName = product.moduleLabel ? `${product.family} · ${product.moduleLabel}` : product.name;

  const steps = await db.select().from(demoSteps).where(eq(demoSteps.productSlug, demo.productSlug)).orderBy(asc(demoSteps.position));
  const questions = await db
    .select()
    .from(discoveryQuestions)
    .where(eq(discoveryQuestions.productSlug, demo.productSlug))
    .orderBy(asc(discoveryQuestions.position));
  const personaRows = demo.personaSlugs.length ? await db.select().from(personas).where(inArray(personas.slug, demo.personaSlugs)) : [];
  const [pain] = demo.painSlug ? await db.select().from(pains).where(eq(pains.slug, demo.painSlug)).limit(1) : [];

  const end = demo.endedAt ?? new Date();
  let start = demo.startedAt ?? demo.createdAt;
  // ImpactIQ needs end after start, within a day.
  if (end.getTime() - start.getTime() < 60_000) start = new Date(end.getTime() - 60_000);
  if (end.getTime() - start.getTime() > DAY_MS) start = new Date(end.getTime() - DAY_MS);

  const summaryInput: SummaryInput = {
    productName,
    prospectName: demo.prospectName,
    date: start,
    durationSeconds: Math.max(0, (end.getTime() - start.getTime()) / 1000 - demo.pausedSeconds),
    pausedSeconds: demo.pausedSeconds,
    pauseCount: demo.pauseCount,
    expectedOutcome: expectedOutcomeLabel(demo.expectedOutcomes, demo.expectedOutcomeOther),
    demoType: demo.demoType,
    personaLabels: demo.personaSlugs.map((s) => personaRows.find((p) => p.slug === s)?.label ?? s),
    painLabel: pain?.label ?? demo.painSlug,
    discovery: questions.filter((q) => demo.discoveryAnswers[q.id]).map((q) => ({ question: q.question, answer: demo.discoveryAnswers[q.id]! })),
    stepsShown: steps.filter((s) => (demo.stepSeconds[s.id] ?? 0) > 0 && !demo.skippedStepIds.includes(s.id)).map((s) => s.title),
    stepsSkipped: steps.filter((s) => demo.skippedStepIds.includes(s.id)).map((s) => s.title),
    competitorsMentioned: demo.competitorsMentioned,
    resonated: demo.resonated,
    nextStep: demo.nextStep,
    notes: demo.wrapUpNotes,
    stepNotes: steps.filter((s) => demo.stepNotes[s.id]?.trim()).map((s) => ({ step: s.title, note: demo.stepNotes[s.id]! })),
  };
  let notes = buildDemoSummary(summaryInput);
  if (notes.length > NOTES_MAX) notes = `${notes.slice(0, NOTES_MAX - 1)}…`;
  const prospect = demo.prospectName.trim();

  return {
    ownerEmail: owner.email.toLowerCase(),
    activityType,
    title: `Demo: ${productName}${prospect ? ` for ${prospect}` : ""}`.slice(0, 500),
    startDatetime: start.toISOString(),
    endDatetime: end.toISOString(),
    notes,
    externalRef: `demoiq:demo:${demo.id}`,
    ...(demo.demoType ? { subtype: demo.demoType } : {}),
  };
}

/**
 * Sends one completed demo to ImpactIQ and records the outcome on the demo. Never throws:
 * a failure is saved as impactiq_status = failed with a readable message, for the retry button.
 */
export async function logDemoToImpactIq(db: Db, env: Env, demoId: string): Promise<DemoSession | null> {
  const [demo] = await db.select().from(demoSessions).where(eq(demoSessions.id, demoId)).limit(1);
  if (!demo || demo.status !== "completed") return demo ?? null;
  const save = async (fields: Partial<DemoSession>) => {
    const [row] = await db.update(demoSessions).set(fields).where(eq(demoSessions.id, demoId)).returning();
    return row ?? null;
  };
  try {
    const cfg = await loadImpactIqConfig(db, env);
    if (!cfg) return save({ impactiqStatus: null, impactiqError: null });
    if (demo.impactiqStatus !== "pending") await save({ impactiqStatus: "pending", impactiqError: null });
    const result = await logActivity(cfg, await activityForDemo(db, demo, cfg.activityType));
    return save({
      impactiqStatus: "logged",
      impactiqActivityId: result.activityId,
      impactiqUrl: result.url,
      impactiqError: null,
      impactiqLoggedAt: new Date(),
    });
  } catch (err) {
    const message = err instanceof ImpactIqError ? err.message : "Logging to ImpactIQ failed.";
    if (!(err instanceof ImpactIqError)) console.error("[impactiq] log failed:", err instanceof Error ? err.message : err);
    return save({ impactiqStatus: "failed", impactiqError: message }).catch(() => null);
  }
}

/** A restart can cut a send short; those demos get the retry button instead of spinning forever. */
export async function failInterruptedImpactIqLogs(db: Db): Promise<void> {
  await db
    .update(demoSessions)
    .set({ impactiqStatus: "failed", impactiqError: "Interrupted by a restart. Send it again." })
    .where(eq(demoSessions.impactiqStatus, "pending"));
}
