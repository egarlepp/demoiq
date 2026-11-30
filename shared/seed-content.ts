import { z } from "zod";
import { STEP_ROLES } from "./demo-plan";

/**
 * The portable content format DemoIQ imports from (and, in a later step, exports to).
 * `seed/content.json` ships only the starter roles; `server/test-fixtures/content.json` is a full example.
 */
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lower-case letters, digits and dashes only");
const nonEmpty = z.string().trim().min(1);

export const seedContentSchema = z.object({
  version: z.literal(1),
  source: z.string(),
  personas: z.array(z.object({ slug, label: nonEmpty, group: nonEmpty.default("Other") })),
  pains: z.array(z.object({ slug, label: nonEmpty, productSlugs: z.array(slug).default([]) })),
  products: z.array(
    z.object({
      slug,
      name: nonEmpty,
      tagline: z.string(),
      family: nonEmpty,
      moduleLabel: z.string().nullable(),
      closingQuestion: z.string(),
      resonatedOptions: z.array(nonEmpty),
      icon: z.string().nullable().optional(),
      iconColor: z.string().nullable().optional(),
      steps: z.array(
        z.object({
          title: nonEmpty,
          durationMinutes: z.number().int().min(0).max(120),
          optional: z.boolean(),
          role: z.enum(STEP_ROLES).default("core"),
          talkTrack: z.array(z.string()),
          doSteps: z.array(z.object({ action: z.string(), nav: z.string(), tip: z.string() })),
          keyPoints: z.array(z.string()),
          why: z.string(),
          checkIn: z.string(),
          icon: z.string().nullable().optional(),
          iconColor: z.string().nullable().optional(),
        }),
      ),
      discovery: z.array(
        z.object({
          question: nonEmpty,
          hint: z.string(),
          options: z.array(
            z.object({
              label: nonEmpty,
              impactType: z.enum(["ok", "warn", "info"]),
              impactText: z.string(),
            }),
          ),
        }),
      ),
      objections: z.array(z.object({ question: nonEmpty, answer: nonEmpty })),
      competitors: z.array(
        z.object({
          key: slug,
          label: nonEmpty,
          points: z.array(z.object({ headline: nonEmpty, detail: z.string() })),
        }),
      ),
    }),
  ),
  kb: z.array(
    z.object({
      productSlugs: z.array(slug),
      keywords: z.array(z.string()),
      question: nonEmpty,
      answer: nonEmpty,
    }),
  ),
});

export type SeedContent = z.infer<typeof seedContentSchema>;
