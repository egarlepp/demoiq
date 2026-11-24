import { z } from "zod";

/** Wrap-up "next step agreed" choices. Admin-editable in the admin console step. */
export const NEXT_STEPS = ["Full SE technical demo", "POC or trial", "Follow-up call", "Send resources only", "No next step agreed"] as const;

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const uuid = z.string().uuid();
const shortText = z.string().trim().max(200);
const longText = z.string().max(10_000);

export const createDemoBody = z.object({
  productSlug: slug,
  prospectName: shortText.default(""),
  painSlug: slug.nullable().default(null),
  personaSlugs: z.array(slug).max(30).default([]),
});
export type CreateDemoBody = z.infer<typeof createDemoBody>;

/** Autosave payload while a demo runs. Every field is optional; only what is sent changes. */
export const updateDemoBody = z
  .object({
    prospectName: shortText,
    painSlug: slug.nullable(),
    personaSlugs: z.array(slug).max(30),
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

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date like 2026-12-01").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "is not a real date");

/** Wrap-up → Request a POC in CriteriaIQ. Matches CriteriaIQ's POST /api/v1/evaluation-requests. */
export const criteriaIqRequestBody = z
  .object({
    customerId: z.number().int().positive(),
    solutionIds: z.array(z.number().int().positive()).min(1, "Pick at least one solution").max(100),
    startDate: isoDate,
    endDate: isoDate,
    topReasons: z.string().trim().min(1, "Say why they want a POC").max(5_000),
    compellingEvent: z.string().trim().min(1, "Add the compelling event").max(5_000),
  })
  .refine((b) => b.endDate >= b.startDate, { message: "The end date must be on or after the start date", path: ["endDate"] });
export type CriteriaIqRequestBody = z.infer<typeof criteriaIqRequestBody>;
