/**
 * Builds one demo plan from the steps of one or more solutions (components), fitted to the meeting length.
 *
 * - Each step has a role. A plan opens with one "opening" step and ends with one "closing" step, both taken
 *   from the first solution that has one, so a three-component demo doesn't introduce itself three times.
 *   The other solutions' opening and closing steps are left out.
 * - With a meeting length, part of the meeting is kept for discovery and questions (MEETING_RESERVE_MINUTES),
 *   and main steps are added until the rest is used up. Required steps come before optional ones, and the
 *   solutions take turns, so every chosen solution gets its first steps in before any gets its last.
 * - Kept steps stay in story order: opening, then each solution's main steps in its own order (solutions in
 *   the order chosen), then closing.
 */

export const STEP_ROLES = ["opening", "core", "closing"] as const;
export type StepRole = (typeof STEP_ROLES)[number];

export const STEP_ROLE_LABELS: Record<StepRole, string> = {
  opening: "Opening: used once, at the start",
  core: "Main step",
  closing: "Closing: used once, at the end",
};

export const MEETING_LENGTHS = [30, 60, 90, 120] as const;
export type MeetingLength = (typeof MEETING_LENGTHS)[number];

/** Minutes of the meeting kept for discovery, questions and small talk rather than demo steps. */
export const MEETING_RESERVE_MINUTES: Record<MeetingLength, number> = { 30: 5, 60: 10, 90: 15, 120: 20 };

/** The most solutions one demo can combine. */
export const MAX_DEMO_PRODUCTS = 6;

export interface PlanStepInput {
  id: string;
  productSlug: string;
  position: number;
  title: string;
  durationMinutes: number;
  optional: boolean;
  role: StepRole;
}

export type CutReason = "time" | "duplicate";

export interface DemoPlan<S extends PlanStepInput> {
  steps: S[];
  /** Steps left out, in story order: "duplicate" for another solution's opening or closing, "time" to fit the meeting. */
  cut: { step: S; reason: CutReason }[];
  /** The meeting length, or null when none was given (then nothing is cut for time). */
  meetingMinutes: MeetingLength | null;
  /** Minutes kept for discovery and questions; 0 without a meeting length. */
  reserveMinutes: number;
  /** Minutes available for steps; null without a meeting length. */
  budgetMinutes: number | null;
  plannedMinutes: number;
}

const sum = (steps: readonly PlanStepInput[]) => steps.reduce((n, s) => n + s.durationMinutes, 0);

export function buildDemoPlan<S extends PlanStepInput>(
  productSlugs: readonly string[],
  allSteps: readonly S[],
  meetingMinutes: MeetingLength | null,
): DemoPlan<S> {
  const order = [...new Set(productSlugs)];
  const byProduct = order.map((slug) =>
    allSteps.filter((s) => s.productSlug === slug).sort((a, b) => a.position - b.position),
  );
  const cut: { step: S; reason: CutReason }[] = [];

  const pick = (role: "opening" | "closing"): S | null => {
    let chosen: S | null = null;
    for (const steps of byProduct) {
      for (const s of steps.filter((x) => x.role === role)) {
        if (chosen) cut.push({ step: s, reason: "duplicate" });
        else chosen = s;
      }
    }
    return chosen;
  };
  const opening = pick("opening");
  const closing = pick("closing");
  const core = byProduct.map((steps) => steps.filter((s) => s.role === "core"));

  const reserveMinutes = meetingMinutes ? MEETING_RESERVE_MINUTES[meetingMinutes] : 0;
  const budgetMinutes = meetingMinutes ? meetingMinutes - reserveMinutes : null;
  const kept = new Set<string>();

  if (budgetMinutes === null) {
    for (const steps of core) for (const s of steps) kept.add(s.id);
  } else {
    let used = (opening?.durationMinutes ?? 0) + (closing?.durationMinutes ?? 0);
    // Required steps first, then optional ones; within each, the solutions take turns in story order.
    for (const optional of [false, true]) {
      const queues = core.map((steps) => steps.filter((s) => s.optional === optional));
      for (let round = 0; queues.some((q) => round < q.length); round++) {
        for (const q of queues) {
          const s = q[round];
          if (s && used + s.durationMinutes <= budgetMinutes) {
            kept.add(s.id);
            used += s.durationMinutes;
          }
        }
      }
    }
  }

  const middle: S[] = [];
  for (const steps of core) {
    for (const s of steps) {
      if (kept.has(s.id)) middle.push(s);
      else cut.push({ step: s, reason: "time" });
    }
  }
  const steps = [...(opening ? [opening] : []), ...middle, ...(closing ? [closing] : [])];
  const rank = new Map(allSteps.map((s) => [s.id, order.indexOf(s.productSlug) * 10_000 + s.position]));
  cut.sort((a, b) => (rank.get(a.step.id) ?? 0) - (rank.get(b.step.id) ?? 0));
  return { steps, cut, meetingMinutes, reserveMinutes, budgetMinutes, plannedMinutes: sum(steps) };
}

/**
 * A first guess at a step's role for imported content: the first step opens, and the last one closes when its
 * title says so ("Close and Next Steps"). Migration 0012 applied the same rule to existing steps.
 */
export function guessStepRole(index: number, count: number, title: string): StepRole {
  if (count < 2) return "core";
  if (index === 0) return "opening";
  if (index === count - 1 && /close|closing|wrap[- ]up|next steps/i.test(title)) return "closing";
  return "core";
}
