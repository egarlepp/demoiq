/**
 * Turns a "POC or trial" next step into a CriteriaIQ project request (stored there as an evaluation request). CriteriaIQ's API
 * (/api/v1/evaluation-requests, a key with the evaluation-requests:write scope) files the request
 * for the presenter, matched by email, and tells the account's rep and engineer. CriteriaIQ's
 * own team turns the request into a project.
 *
 * The demo id is sent as the request's externalRef, so a retry never files the request twice.
 */
import { eq } from "drizzle-orm";
import { demoSessions, users, type DemoSession } from "@shared/schema";
import type { Db } from "../db";
import type { Env } from "../env";
import { readSetting } from "../lib/settings";
import { trimTrailingSlashes } from "@shared/strings";

export interface CriteriaIqConfig {
  baseUrl: string;
  apiKey: string;
}

const TIMEOUT_MS = 20_000;

export class CriteriaIqError extends Error {
  constructor(
    message: string,
    /** True when the saved settings are wrong (URL, key), not the request. */
    readonly config = false,
  ) {
    super(message);
  }
}

/** The saved CriteriaIQ settings, or null when the URL or key is missing. */
export async function loadCriteriaIqConfig(db: Db, env: Env): Promise<CriteriaIqConfig | null> {
  const baseUrl = await readSetting(db, "criteriaiq.baseUrl", env.ENCRYPTION_KEY);
  const apiKey = await readSetting(db, "criteriaiq.apiKey", env.ENCRYPTION_KEY);
  if (!baseUrl || !apiKey) return null;
  return { baseUrl: trimTrailingSlashes(baseUrl), apiKey };
}

export interface CriteriaIqOption {
  id: number;
  name: string;
}

/** A CriteriaIQ solution, with how CriteriaIQ draws it (CriteriaIQ 0.12.12+; older ones send neither). */
export interface CriteriaIqSolution extends CriteriaIqOption {
  /** Lucide icon name as CriteriaIQ saves it (PascalCase, like "ShieldCheck"), or null. */
  iconName: string | null;
  /** Path (or URL) of its uploaded graphic on CriteriaIQ, or null. Wins over iconName. */
  graphicUrl: string | null;
  /** The solution's type and description, or null (CriteriaIQ sends them from the version that lists components). */
  solutionType: string | null;
  description: string | null;
  /** Its active components, by name. Empty from a CriteriaIQ that doesn't list them yet. */
  components: CriteriaIqComponent[];
}

export interface CriteriaIqComponent extends CriteriaIqOption {
  description: string | null;
}

export interface CriteriaIqOptions {
  accounts: CriteriaIqOption[];
  solutions: CriteriaIqSolution[];
}

/** What the presenter fills in on the wrap-up page. */
export interface EvaluationRequestInput {
  customerId: number;
  solutionIds: number[];
  startDate: string;
  endDate: string;
  topReasons: string;
  compellingEvent: string;
}

export interface EvaluationRequestBody extends EvaluationRequestInput {
  requesterEmail: string;
  externalRef: string;
}

export interface EvaluationRequestResult {
  id: number;
  status: string;
  created: boolean;
  url: string | null;
}

interface Reply {
  data?: unknown;
  code?: string;
  message?: string;
  solutionIds?: number[];
}

/** What each CriteriaIQ answer means for the person reading it in DemoIQ. */
function describe(status: number, reply: Reply, email?: string): CriteriaIqError {
  switch (reply.code) {
    case "requester_not_found":
      return new CriteriaIqError(
        `CriteriaIQ has no active internal user with the email ${email ?? "on your account"}. Ask a CriteriaIQ admin to add you.`,
      );
    case "account_not_found":
      return new CriteriaIqError("CriteriaIQ no longer has that account, or it's inactive. Pick another.");
    case "unknown_solutions":
      return new CriteriaIqError("One of the solutions is no longer active in CriteriaIQ. Pick them again.");
    case "external_ref_conflict":
      return new CriteriaIqError("CriteriaIQ already has a request for this demo from someone else.");
    case "invalid_request":
      return new CriteriaIqError(
        `CriteriaIQ refused the request as invalid${reply.message ? `: ${reply.message}` : "."}`,
      );
  }
  if (status === 401)
    return new CriteriaIqError("CriteriaIQ refused the API key. Check it under Admin → Integrations.", true);
  if (status === 403) {
    return new CriteriaIqError(
      "This CriteriaIQ key can't be used by DemoIQ. In CriteriaIQ, go to Admin › Integrations › API Keys and create a key with the “Project requests only (DemoIQ)” preset (it may say Evaluation or POC, after CriteriaIQ's Terminology setting). Read and write keys don't include it.",
      true,
    );
  }
  if (status === 404) return new CriteriaIqError("This CriteriaIQ doesn't have the project request API yet.", true);
  if (status === 429) return new CriteriaIqError("CriteriaIQ's rate limit was reached. Try again in a minute.");
  return new CriteriaIqError(`CriteriaIQ returned ${status}.`);
}

async function call(
  cfg: CriteriaIqConfig,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; reply: Reply }> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new CriteriaIqError(
      err instanceof Error && err.name === "TimeoutError"
        ? "CriteriaIQ took too long to answer."
        : "Couldn't reach CriteriaIQ. Check the URL.",
      true,
    );
  }
  const reply = (await res.json().catch(() => ({}))) as Reply;
  return { status: res.status, reply };
}

function toOptions(list: unknown): CriteriaIqOption[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((o): o is { id: number; name: string } => typeof o?.id === "number" && typeof o?.name === "string")
    .map((o) => ({ id: o.id, name: o.name }));
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const isOption = (o: unknown): o is { id: number; name: string } & Record<string, unknown> =>
  typeof (o as { id?: unknown } | null)?.id === "number" && typeof (o as { name?: unknown }).name === "string";

function toComponents(list: unknown): CriteriaIqComponent[] {
  if (!Array.isArray(list)) return [];
  return list.filter(isOption).map((c) => ({ id: c.id, name: c.name.trim(), description: str(c.description) }));
}

function toSolutions(list: unknown): CriteriaIqSolution[] {
  if (!Array.isArray(list)) return [];
  return list.filter(isOption).map((o) => ({
    id: o.id,
    name: o.name,
    iconName: str(o.iconName),
    graphicUrl: str(o.graphicUrl),
    solutionType: str(o.solutionType),
    description: str(o.description),
    components: toComponents(o.components),
  }));
}

/** CriteriaIQ's active solutions, and its accounts matching `account` (2+ characters). */
export async function getCriteriaIqOptions(cfg: CriteriaIqConfig, account = ""): Promise<CriteriaIqOptions> {
  const q = account.trim();
  const { status, reply } = await call(
    cfg,
    "GET",
    `/api/v1/evaluation-requests/options${q ? `?account=${encodeURIComponent(q)}` : ""}`,
  );
  if (status !== 200 || !reply.data || typeof reply.data !== "object") throw describe(status, reply);
  const data = reply.data as { accounts?: unknown; solutions?: unknown };
  return { accounts: toOptions(data.accounts), solutions: toSolutions(data.solutions) };
}

export async function createEvaluationRequest(
  cfg: CriteriaIqConfig,
  body: EvaluationRequestBody,
): Promise<EvaluationRequestResult> {
  const { status, reply } = await call(cfg, "POST", "/api/v1/evaluation-requests", body);
  const data = reply.data as Partial<EvaluationRequestResult> | undefined;
  if ((status === 200 || status === 201) && typeof data?.id === "number") {
    return { id: data.id, status: data.status ?? "open", created: Boolean(data.created), url: data.url ?? null };
  }
  throw describe(status, reply, body.requesterEmail);
}

/** Checks the URL and key without creating anything. */
export async function testCriteriaIq(cfg: CriteriaIqConfig): Promise<{ solutions: number }> {
  const options = await getCriteriaIqOptions(cfg);
  return { solutions: options.solutions.length };
}

/**
 * Files the evaluation request for a finished demo and records it on the demo. Throws a
 * CriteriaIqError the presenter can read; the demo is unchanged when it fails.
 */
export async function requestPocInCriteriaIq(
  db: Db,
  cfg: CriteriaIqConfig,
  demo: DemoSession,
  input: EvaluationRequestInput,
): Promise<DemoSession> {
  const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.id, demo.userId)).limit(1);
  if (!owner) throw new CriteriaIqError("This demo's presenter no longer exists.");
  const result = await createEvaluationRequest(cfg, {
    ...input,
    requesterEmail: owner.email.toLowerCase(),
    externalRef: `demoiq:demo:${demo.id}`,
  });
  const [row] = await db
    .update(demoSessions)
    .set({
      criteriaiqRequestId: result.id,
      criteriaiqUrl: result.url,
      criteriaiqRequestedAt: demo.criteriaiqRequestedAt ?? new Date(),
    })
    .where(eq(demoSessions.id, demo.id))
    .returning();
  return row ?? demo;
}
