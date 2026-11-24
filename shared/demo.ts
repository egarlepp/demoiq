import { z } from "zod";

/** Wrap-up "next step agreed" choices. Admin-editable in the admin console step. */
export const NEXT_STEPS = ["Full SE technical demo", "POC or trial", "Follow-up call", "Send resources only", "No next step agreed"] as const;

/** Setup "what do you expect this demo to lead to?" choices. */
export const EXPECTED_OUTCOMES = [
  "POC or trial",
  "Deal close or commercial decision",
  "Another demo",
  "Technical deep dive or architecture review",
  "Security or compliance review",
  "Proposal, pricing or quote",
  "Executive briefing",
  "Shortlist for an RFP or evaluation",
  "Expansion or renewal",
  "Education only, no decision expected",
  "Other",
] as const;
export type ExpectedOutcome = (typeof EXPECTED_OUTCOMES)[number];

/** The expected outcome as it reads in summaries: "Other" shows the presenter's own words. */
export function expectedOutcomeLabel(outcome: string | null, other: string): string | null {
  if (!outcome) return null;
  return outcome === "Other" ? other.trim() || "Other" : outcome;
}

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const uuid = z.string().uuid();
const shortText = z.string().trim().max(200);
const longText = z.string().max(10_000);

export const createDemoBody = z.object({
  productSlug: slug,
  prospectName: shortText.default(""),
  painSlug: slug.nullable().default(null),
  personaSlugs: z.array(slug).max(30).default([]),
  expectedOutcome: z.enum(EXPECTED_OUTCOMES).nullable().default(null),
  expectedOutcomeOther: shortText.default(""),
  /** An ImpactIQ Demo Subtype name. Free text: ImpactIQ ignores a name it doesn't know. */
  demoType: shortText.nullable().default(null).transform((v) => v || null),
});
export type CreateDemoBody = z.infer<typeof createDemoBody>;

/** Autosave payload while a demo runs. Every field is optional; only what is sent changes. */
export const updateDemoBody = z
  .object({
    prospectName: shortText,
    painSlug: slug.nullable(),
    personaSlugs: z.array(slug).max(30),
    expectedOutcome: z.enum(EXPECTED_OUTCOMES).nullable(),
    expectedOutcomeOther: shortText,
    demoType: shortText.nullable().transform((v) => v || null),
    discoveryAnswers: z.record(uuid, z.string().max(500)),
    started: z.literal(true),
    currentStepIndex: z.number().int().min(0).max(500),
    stepSeconds: z.record(uuid, z.number().int().min(0).max(24 * 3600)),
    skippedStepIds: z.array(uuid).max(500),
    stepNotes: z.record(uuid, longText),
    competitorsMentioned: z.array(z.string().max(100)).max(50),
    rescueQuery: z.object({ question: z.string().trim().min(1).max(500), kbEntryId: uuid.nullable() }),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");
export type UpdateDemoBody = z.infer<typeof updateDemoBody>;

export const completeDemoBody = z.object({
  resonated: z.array(z.string().max(200)).max(50).default([]),
  nextStep: z.enum(NEXT_STEPS).nullable().default(null),
  wrapUpNotes: longText.default(""),
});
export type CompleteDemoBody = z.infer<typeof completeDemoBody>;
