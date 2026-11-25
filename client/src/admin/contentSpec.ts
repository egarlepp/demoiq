import type { ContentType } from "@shared/schema";
import { STEP_ROLES, STEP_ROLE_LABELS } from "@shared/demo-plan";
import type { SubField } from "./fields";

/**
 * How each content type is edited. The admin form, list titles and history diff all read this,
 * so adding a field to a type means adding it to the schema, the shared zod schema and here.
 */
export type FieldSpec =
  | { name: string; label: string; kind: "text"; hint?: string; required?: boolean; suggestFrom?: boolean; placeholder?: string }
  | { name: string; label: string; kind: "slug"; hint?: string }
  | { name: string; label: string; kind: "textarea"; hint?: string; rows?: number; required?: boolean }
  | { name: string; label: string; kind: "number"; hint?: string; min: number; max: number }
  | { name: string; label: string; kind: "bool"; hint?: string }
  | { name: string; label: string; kind: "select"; hint?: string; options: { value: string; label: string }[] }
  | { name: string; label: string; kind: "strings"; hint?: string; itemLabel: string; multiline?: boolean }
  | { name: string; label: string; kind: "products"; hint?: string }
  /** Edits `name` (a Lucide icon) and `colorField` (its colour) together. */
  | { name: string; label: string; kind: "icon"; hint?: string; colorField: string }
  | { name: string; label: string; kind: "image"; hint?: string }
  | { name: string; label: string; kind: "objects"; hint?: string; itemLabel: string; fields: SubField[]; blank: Record<string, string> };

export interface TypeSpec {
  /** Field shown as the item's name in lists and headings. */
  titleField: string;
  /** Scoped to one product, chosen with the product picker. */
  scoped: boolean;
  /** Items keep a manual order that admins can change. */
  orderable: boolean;
  keyName: "id" | "slug";
  fields: FieldSpec[];
  blank: Record<string, unknown>;
  /** One sentence telling an admin where this content shows up. */
  where: string;
}

const IMPACT_OPTIONS = [
  { value: "info", label: "Note" },
  { value: "ok", label: "Good fit" },
  { value: "warn", label: "Watch out" },
];

export const TYPE_SPECS: Record<ContentType, TypeSpec> = {
  product: {
    titleField: "name",
    scoped: false,
    orderable: true,
    keyName: "slug",
    where: "Solutions appear on the setup screen, grouped by solution type. Where a type has several, the presenter picks the type, then the component.",
    fields: [
      { name: "slug", label: "Short id", kind: "slug", hint: "Used in links and to tie content to this solution. It can't be changed later." },
      { name: "name", label: "Name", kind: "text", required: true },
      { name: "family", label: "Solution type", kind: "text", required: true, suggestFrom: true, hint: "Solutions of the same type are grouped together on the setup screen, as in CriteriaIQ." },
      { name: "moduleLabel", label: "Component", kind: "text", hint: "Optional, e.g. \"Entra ID\" when this solution is one component of its solution type." },
      { name: "tagline", label: "Tagline", kind: "text" },
      { name: "icon", label: "Icon", kind: "icon", colorField: "iconColor", hint: "Shown next to the solution name everywhere, including dropdowns." },
      { name: "image", label: "Logo or image", kind: "image", hint: "Optional. Used instead of the icon wherever both are set. PNG, JPEG, WebP or SVG, up to 150 KB." },
      { name: "closingQuestion", label: "Closing question", kind: "textarea", rows: 2, hint: "Asked on the wrap-up screen." },
      { name: "resonatedOptions", label: "\"What resonated?\" options", kind: "strings", itemLabel: "Option" },
    ],
    blank: { slug: "", name: "", family: "", moduleLabel: "", tagline: "", icon: null, iconColor: null, image: null, closingQuestion: "", resonatedOptions: [] },
  },
  step: {
    titleField: "title",
    scoped: true,
    orderable: true,
    keyName: "id",
    where: "Steps make up the guided demo, in this order.",
    fields: [
      { name: "title", label: "Title", kind: "text", required: true },
      { name: "icon", label: "Icon", kind: "icon", colorField: "iconColor", hint: "Shown in the step list and heading while demoing." },
      { name: "durationMinutes", label: "Planned minutes", kind: "number", min: 0, max: 120 },
      { name: "optional", label: "Optional step (can be skipped without a warning)", kind: "bool" },
      {
        name: "role",
        label: "Place in a combined demo",
        kind: "select",
        options: STEP_ROLES.map((r) => ({ value: r, label: STEP_ROLE_LABELS[r] })),
        hint: "When a demo covers several solutions, it uses one opening and one closing step, from the first solution chosen. Main steps are trimmed to fit the meeting length, optional ones first.",
      },
      { name: "why", label: "Why this step matters", kind: "textarea", rows: 2 },
      { name: "talkTrack", label: "Talk track", kind: "strings", itemLabel: "Paragraph", multiline: true, hint: "Phrases like \"your environment\" become \"Acme's environment\" when the presenter enters a prospect name." },
      {
        name: "doSteps",
        label: "Clicks to show",
        kind: "objects",
        itemLabel: "Click",
        fields: [
          { name: "action", label: "Action", kind: "text" },
          { name: "nav", label: "Where (menu path)", kind: "text" },
          { name: "tip", label: "Tip", kind: "textarea" },
        ],
        blank: { action: "", nav: "", tip: "" },
      },
      { name: "keyPoints", label: "Key points", kind: "strings", itemLabel: "Point" },
      { name: "checkIn", label: "Check-in question", kind: "textarea", rows: 2 },
    ],
    blank: { title: "", icon: null, iconColor: null, durationMinutes: 3, optional: false, role: "core", why: "", talkTrack: [], doSteps: [], keyPoints: [], checkIn: "" },
  },
  discovery: {
    titleField: "question",
    scoped: true,
    orderable: true,
    keyName: "id",
    where: "Discovery questions are asked before the demo; answers shape what the presenter sees.",
    fields: [
      { name: "question", label: "Question", kind: "textarea", rows: 2, required: true },
      { name: "hint", label: "Hint for the presenter", kind: "textarea", rows: 2 },
      {
        name: "options",
        label: "Answers",
        kind: "objects",
        itemLabel: "Answer",
        hint: "At least two. The note shows when the presenter picks that answer.",
        fields: [
          { name: "label", label: "Answer", kind: "text" },
          { name: "impactType", label: "Kind", kind: "select", options: IMPACT_OPTIONS },
          { name: "impactText", label: "Note for the presenter", kind: "textarea" },
        ],
        blank: { label: "", impactType: "info", impactText: "" },
      },
    ],
    blank: { question: "", hint: "", options: [{ label: "", impactType: "info", impactText: "" }, { label: "", impactType: "info", impactText: "" }] },
  },
  objection: {
    titleField: "question",
    scoped: true,
    orderable: true,
    keyName: "id",
    where: "Objections appear in the demo screen's tools panel.",
    fields: [
      { name: "question", label: "Objection", kind: "textarea", rows: 2, required: true },
      { name: "answer", label: "Response", kind: "textarea", rows: 6, required: true },
    ],
    blank: { question: "", answer: "" },
  },
  competitor: {
    titleField: "competitorLabel",
    scoped: true,
    orderable: true,
    keyName: "id",
    where: "Competitor cards appear in the demo screen's tools panel.",
    fields: [
      { name: "competitorLabel", label: "Competitor", kind: "text", required: true },
      { name: "competitorKey", label: "Short id", kind: "slug", hint: "Lower-case, unique within this solution, e.g. \"varonis\"." },
      {
        name: "points",
        label: "Talking points",
        kind: "objects",
        itemLabel: "Point",
        fields: [
          { name: "headline", label: "Headline", kind: "text" },
          { name: "detail", label: "Detail", kind: "textarea" },
        ],
        blank: { headline: "", detail: "" },
      },
    ],
    blank: { competitorLabel: "", competitorKey: "", points: [] },
  },
  kb: {
    titleField: "question",
    scoped: false,
    orderable: false,
    keyName: "id",
    where: "Rescue Me searches these answers during a demo.",
    fields: [
      { name: "question", label: "Question", kind: "textarea", rows: 2, required: true },
      { name: "answer", label: "Answer", kind: "textarea", rows: 6, required: true },
      { name: "keywords", label: "Keywords", kind: "strings", itemLabel: "Keyword", hint: "Extra words people might type that aren't in the question." },
      { name: "productSlugs", label: "Solutions", kind: "products", hint: "Leave all unselected if the answer applies to every solution." },
    ],
    blank: { question: "", answer: "", keywords: [], productSlugs: [] },
  },
  persona: {
    titleField: "label",
    scoped: false,
    orderable: true,
    keyName: "slug",
    where: "Roles are picked on the setup screen and personalise the talk track.",
    fields: [
      { name: "slug", label: "Short id", kind: "slug", hint: "It can't be changed later." },
      { name: "label", label: "Role", kind: "text", required: true },
      { name: "groupLabel", label: "Group", kind: "text", required: true, suggestFrom: true, hint: "Roles are grouped under this heading on the setup screen." },
    ],
    blank: { slug: "", label: "", groupLabel: "" },
  },
  pain: {
    titleField: "label",
    scoped: false,
    orderable: true,
    keyName: "slug",
    where: "Pains are picked on the setup screen and personalise the talk track.",
    fields: [
      { name: "slug", label: "Short id", kind: "slug", hint: "It can't be changed later." },
      { name: "label", label: "Pain", kind: "text", required: true },
      { name: "productSlugs", label: "Most relevant to", kind: "products", hint: "Listed first for these solutions. Leave empty for every solution." },
    ],
    blank: { slug: "", label: "", productSlugs: [] },
  },
};

/** Every value name a field edits: its own name, plus the colour an icon field carries. */
export function fieldNames(f: FieldSpec): string[] {
  return f.kind === "icon" ? [f.name, f.colorField] : [f.name];
}

/** Fields that only exist when an item is created; the API refuses to change them. */
export const CREATE_ONLY = new Set(["slug"]);

export function itemTitle(type: ContentType, item: Record<string, unknown>): string {
  const v = item[TYPE_SPECS[type].titleField];
  return typeof v === "string" && v.trim() ? v : "(untitled)";
}

export function itemKey(type: ContentType, item: Record<string, unknown>): string {
  return String(item[TYPE_SPECS[type].keyName]);
}

/** The editable part of an item, in the shape the API expects back. */
export function formValues(type: ContentType, item: Record<string, unknown>): Record<string, unknown> {
  const spec = TYPE_SPECS[type];
  const out: Record<string, unknown> = {};
  for (const f of spec.fields) for (const name of fieldNames(f)) out[name] = item[name] ?? spec.blank[name] ?? null;
  if (spec.scoped) out.productSlug = item.productSlug;
  if (type === "product" && out.moduleLabel === null) out.moduleLabel = "";
  return out;
}

/** Names of editable fields that differ between two snapshots, for the history view. */
export function changedFields(type: ContentType, a: Record<string, unknown>, b: Record<string, unknown> | undefined): string[] {
  if (!b) return [];
  return TYPE_SPECS[type].fields
    .filter((f) => fieldNames(f).some((n) => JSON.stringify(a[n] ?? null) !== JSON.stringify(b[n] ?? null)))
    .map((f) => f.label);
}
