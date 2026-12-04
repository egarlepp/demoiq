import type { CutReason, MeetingLength, StepRole } from "@shared/demo-plan";
import type { DemoStatus, DoStep, DiscoveryOption, CompetitorPoint, RescueQuery } from "@shared/schema";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Field-level problems for validation errors: [{ path, message }]. */
    readonly details?: unknown,
  ) {
    super(message);
  }
}

interface Envelope<T> {
  data: T;
  error: { code: string; message: string; details?: unknown } | null;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Calls that start, end or swap the session; the server drops the session's CSRF secret on each of them. */
const SESSION_CHANGING = [/^\/auth\/login$/, /^\/auth\/logout$/, /^\/setup$/, /^\/auth\/sso\/link$/];

let csrfToken: Promise<string> | null = null;

/** The session's CSRF token, fetched once and reused until the session changes. */
function getCsrfToken(): Promise<string> {
  csrfToken ??= fetch("/api/auth/csrf", { credentials: "same-origin", cache: "no-store" })
    .then(async (res) => {
      const payload = (await res.json()) as Envelope<{ token: string }>;
      if (!res.ok || !payload.data?.token) throw new ApiError(res.status, "csrf_unavailable", "Could not get a security token from the server");
      return payload.data.token;
    })
    .catch((err: unknown) => {
      csrfToken = null;
      throw err;
    });
  return csrfToken;
}

/** Forget the cached CSRF token, so the next state-changing call fetches a new one (after sign-in or sign-out). */
export function resetCsrfToken(): void {
  csrfToken = null;
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown; keepalive?: boolean }): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const mutating = !SAFE_METHODS.has(method);

  const send = async (): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (init?.body !== undefined) headers["Content-Type"] = "application/json";
    if (mutating) headers["X-CSRF-Token"] = await getCsrfToken();
    return fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      keepalive: init?.keepalive,
      headers,
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  };

  let res = await send();
  let payload = await readEnvelope<T>(res);
  // The session behind the cached token was replaced (expired, or signed in elsewhere): fetch a new token, retry once.
  if (mutating && res.status === 403 && payload?.error?.code === "csrf_invalid") {
    resetCsrfToken();
    res = await send();
    payload = await readEnvelope<T>(res);
  }
  if (mutating && res.ok && SESSION_CHANGING.some((re) => re.test(path))) resetCsrfToken();
  if (!payload) throw new ApiError(res.status, "bad_response", `Unexpected response from server (${res.status})`);
  if (!res.ok || payload.error) {
    throw new ApiError(res.status, payload.error?.code ?? "error", payload.error?.message ?? `Request failed (${res.status})`, payload.error?.details);
  }
  return payload.data;
}

async function readEnvelope<T>(res: Response): Promise<Envelope<T> | undefined> {
  try {
    return (await res.json()) as Envelope<T>;
  } catch {
    return undefined;
  }
}

export interface Me {
  id: string;
  email: string;
  displayName: string;
  role: "rep" | "se" | "admin";
}

export interface CatalogProduct {
  slug: string;
  name: string;
  tagline: string;
  family: string;
  moduleLabel: string | null;
  icon: string | null;
  iconColor: string | null;
  image: string | null;
  status: string;
}

export interface Persona {
  slug: string;
  label: string;
  group: string;
}

export interface Pain {
  slug: string;
  label: string;
  productSlugs: string[];
}

export interface Catalog {
  products: CatalogProduct[];
  personas: Persona[];
  pains: Pain[];
}

export interface Step {
  id: string;
  productSlug: string;
  position: number;
  title: string;
  durationMinutes: number;
  optional: boolean;
  role: StepRole;
  talkTrack: string[];
  doSteps: DoStep[];
  keyPoints: string[];
  why: string;
  checkIn: string;
  icon: string | null;
  iconColor: string | null;
}

export interface DiscoveryQuestion {
  id: string;
  position: number;
  question: string;
  hint: string;
  options: DiscoveryOption[];
}

export interface Objection {
  id: string;
  question: string;
  answer: string;
}

export interface CompetitorCard {
  id: string;
  competitorKey: string;
  competitorLabel: string;
  points: CompetitorPoint[];
}

export type PackageProduct = CatalogProduct & { closingQuestion: string; resonatedOptions: string[] };

export interface ProductPackage {
  product: PackageProduct;
  steps: Step[];
  discovery: DiscoveryQuestion[];
  objections: Objection[];
  competitors: CompetitorCard[];
}

/** A demo's merged plan across one or more products (GET /content/plan). */
export interface DemoPackage extends ProductPackage {
  /** Every product in the demo, in the order chosen; `product` is the first. */
  products: PackageProduct[];
  cut: { step: Step; reason: CutReason }[];
  plan: {
    meetingMinutes: MeetingLength | null;
    reserveMinutes: number;
    budgetMinutes: number | null;
    plannedMinutes: number;
  };
}

export interface KbEntry {
  id: string;
  productSlugs: string[];
  keywords: string[];
  question: string;
  answer: string;
}

export interface Demo {
  id: string;
  userId: string;
  productSlug: string;
  productSlugs: string[];
  meetingMinutes: MeetingLength | null;
  prospectName: string;
  painSlug: string | null;
  personaSlugs: string[];
  status: DemoStatus;
  discoveryAnswers: Record<string, string>;
  currentStepIndex: number;
  stepSeconds: Record<string, number>;
  skippedStepIds: string[];
  stepNotes: Record<string, string>;
  competitorsMentioned: string[];
  rescueQueries: RescueQuery[];
  resonated: string[];
  nextStep: string | null;
  wrapUpNotes: string;
  expectedOutcomes: string[];
  expectedOutcomeOther: string;
  startedAt: string | null;
  endedAt: string | null;
  pausedAt: string | null;
  pausedSeconds: number;
  pauseCount: number;
  criteriaiqRequestId: number | null;
  criteriaiqUrl: string | null;
  criteriaiqRequestedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DemoEvent {
  id: number;
  demoId: string;
  at: string;
  kind: "started" | "step" | "paused" | "resumed" | "completed" | "abandoned";
  stepId: string | null;
  stepIndex: number | null;
  stepTitle: string | null;
  detail: { fromStepTitle?: string; fromStepIndex?: number; skippedFrom?: boolean; pausedSeconds?: number };
}

export interface CriteriaIqOption {
  id: number;
  name: string;
}

export interface CriteriaIqOptions {
  configured: boolean;
  accounts: CriteriaIqOption[];
  solutions: CriteriaIqOption[];
}

export interface DemoListItem {
  id: string;
  productSlug: string;
  /** Every product in the demo; the name and icon are the first one's. */
  productSlugs: string[];
  productName: string;
  productIcon: string | null;
  productIconColor: string | null;
  productImage: string | null;
  prospectName: string;
  status: DemoStatus;
  nextStep: string | null;
  startedAt: string | null;
  endedAt: string | null;
  pausedSeconds: number;
  createdAt: string;
  updatedAt: string;
}
