import { z } from "zod";
import { STEP_ROLES } from "./demo-plan";
import { iconColor, iconName, imageDataUri, optional } from "./icons";
import type { ContentType } from "./schema";

/** Request schemas for the admin content API, shared by the server (validation) and the editors (types). */
const slug = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lower-case letters, digits and dashes, starting with a letter or digit");
const req = (max: number) => z.string().trim().min(1, "required").max(max);
const opt = (max: number) => z.string().trim().max(max);
const list = (max: number, itemMax: number) => z.array(z.string().trim().min(1).max(itemMax)).max(max);

export const contentStatus = z.enum(["draft", "published", "retired"]);

const meta = {
  status: contentStatus.optional(),
  /** Stamps "last reviewed" with the current time. */
  markReviewed: z.literal(true).optional(),
};

export const CONTENT_SCHEMAS = {
  product: z.object({
    slug,
    name: req(200),
    tagline: opt(300).default(""),
    family: req(200),
    moduleLabel: opt(200).nullable().default(null).transform((v) => (v ? v : null)),
    closingQuestion: opt(2000).default(""),
    resonatedOptions: list(50, 200).default([]),
    icon: optional(iconName),
    iconColor: optional(iconColor),
    image: optional(imageDataUri),
    ...meta,
  }),
  step: z.object({
    productSlug: slug,
    title: req(300),
    durationMinutes: z.number().int().min(0).max(120),
    optional: z.boolean().default(false),
    role: z.enum(STEP_ROLES).default("core"),
    talkTrack: list(30, 5000).default([]),
    doSteps: z.array(z.object({ action: req(500), nav: opt(1000).default(""), tip: opt(1000).default("") })).max(30).default([]),
    keyPoints: list(30, 500).default([]),
    why: opt(2000).default(""),
    checkIn: opt(1000).default(""),
    icon: optional(iconName),
    iconColor: optional(iconColor),
    ...meta,
  }),
  discovery: z.object({
    productSlug: slug,
    question: req(500),
    hint: opt(1000).default(""),
    options: z
      .array(z.object({ label: req(200), impactType: z.enum(["ok", "warn", "info"]).default("info"), impactText: opt(1000).default("") }))
      .min(2, "at least two answers")
      .max(12)
      .refine((o) => new Set(o.map((x) => x.label.toLowerCase())).size === o.length, "answers must be different"),
    ...meta,
  }),
  objection: z.object({ productSlug: slug, question: req(500), answer: req(5000), ...meta }),
  competitor: z.object({
    productSlug: slug,
    competitorKey: slug,
    competitorLabel: req(200),
    points: z.array(z.object({ headline: req(300), detail: opt(2000).default("") })).max(20).default([]),
    ...meta,
  }),
  kb: z.object({
    productSlugs: z.array(slug).max(50).default([]),
    keywords: list(50, 100).default([]),
    question: req(500),
    answer: req(5000),
    ...meta,
  }),
  persona: z.object({ slug, label: req(200), groupLabel: req(100).default("Other"), ...meta }),
  pain: z.object({ slug, label: req(200), productSlugs: z.array(slug).max(50).default([]), ...meta }),
} satisfies Record<ContentType, z.ZodObject>;

export type ContentInput<T extends ContentType> = z.input<(typeof CONTENT_SCHEMAS)[T]>;

/** Types ordered per product (and reorderable); the rest are ordered by sort order or question. */
export const PRODUCT_SCOPED: readonly ContentType[] = ["step", "discovery", "objection", "competitor"];
/** Types whose primary key is a slug chosen by the admin rather than a generated id. */
export const SLUG_KEYED: readonly ContentType[] = ["product", "persona", "pain"];

export const CONTENT_LABELS: Record<ContentType, { one: string; many: string }> = {
  product: { one: "Solution", many: "Solutions" },
  step: { one: "Demo step", many: "Demo steps" },
  discovery: { one: "Discovery question", many: "Discovery questions" },
  objection: { one: "Objection", many: "Objections" },
  competitor: { one: "Competitor card", many: "Competitor cards" },
  kb: { one: "Rescue Me answer", many: "Rescue Me answers" },
  persona: { one: "Role", many: "Roles" },
  pain: { one: "Pain", many: "Pains" },
};

export const reorderBody = z.object({ productSlug: slug.optional(), ids: z.array(z.string().min(1).max(100)).min(1).max(500) });
