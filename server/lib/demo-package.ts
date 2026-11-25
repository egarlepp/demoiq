import { asc, inArray } from "drizzle-orm";
import { buildDemoPlan, type CutReason, type DemoPlan, type MeetingLength } from "@shared/demo-plan";
import {
  competitorCards,
  demoSteps,
  discoveryQuestions,
  objections,
  products,
  type ContentStatus,
} from "@shared/schema";
import { roleAtLeast, type Role } from "@shared/roles";
import type { Db } from "../db";

/** Admins see drafts too (to preview them); everyone else sees published content only. */
export const contentStatusesFor = (role: Role | undefined): ContentStatus[] =>
  role && roleAtLeast(role, "admin") ? ["draft", "published"] : ["published"];

type Product = typeof products.$inferSelect;
type Step = typeof demoSteps.$inferSelect;
type Question = typeof discoveryQuestions.$inferSelect;
type Objection = typeof objections.$inferSelect;
type Competitor = typeof competitorCards.$inferSelect;

/** Everything one demo runs from: one or more solutions, merged into a single plan that fits the meeting. */
export interface DemoPackage {
  /**
   * The first solution, which the demo is filed under, with the closing question of the solution that
   * closes the demo and every solution's "what resonated" options.
   */
  product: Product;
  /** Every solution in the demo, in the order chosen. */
  products: Product[];
  steps: Step[];
  /** Steps left out, and why. */
  cut: { step: Step; reason: CutReason }[];
  plan: Omit<DemoPlan<Step>, "steps" | "cut">;
  discovery: Question[];
  objections: Objection[];
  competitors: Competitor[];
}

const byOrder = <T>(slugs: string[], rows: T[], slugOf: (r: T) => string) =>
  [...rows].sort((a, b) => slugs.indexOf(slugOf(a)) - slugs.indexOf(slugOf(b)));

/** Keeps the first of each key, so two solutions asking the same question ask it once. */
function uniqueBy<T>(rows: T[], key: (r: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = key(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Loads and merges the content of `productSlugs`. Returns null when any of them is missing or not visible,
 * so callers can answer 404 rather than run a demo with a solution silently left out.
 */
export async function loadDemoPackage(
  db: Db,
  productSlugs: string[],
  meetingMinutes: MeetingLength | null,
  statuses: ContentStatus[],
): Promise<DemoPackage | null> {
  const slugs = [...new Set(productSlugs)];
  if (!slugs.length) return null;
  const visible = <T extends { status: ContentStatus }>(rows: T[]) => rows.filter((r) => statuses.includes(r.status));

  const [productRows, stepRows, questionRows, objectionRows, competitorRows] = await Promise.all([
    db.select().from(products).where(inArray(products.slug, slugs)),
    db.select().from(demoSteps).where(inArray(demoSteps.productSlug, slugs)).orderBy(asc(demoSteps.position)),
    db.select().from(discoveryQuestions).where(inArray(discoveryQuestions.productSlug, slugs)).orderBy(asc(discoveryQuestions.position)),
    db.select().from(objections).where(inArray(objections.productSlug, slugs)).orderBy(asc(objections.position)),
    db.select().from(competitorCards).where(inArray(competitorCards.productSlug, slugs)).orderBy(asc(competitorCards.position)),
  ]);
  const chosen = byOrder(slugs, visible(productRows), (p) => p.slug);
  if (chosen.length !== slugs.length) return null;

  const { steps, cut, ...plan } = buildDemoPlan(slugs, visible(stepRows), meetingMinutes);
  // The closing question comes from the solution whose closing step ends the demo; wrap-up offers every
  // solution's "what resonated" options.
  const closingProduct = chosen.find((p) => p.slug === steps.at(-1)?.productSlug && p.closingQuestion) ?? chosen.find((p) => p.closingQuestion);
  const primary = chosen[0]!;
  return {
    product: {
      ...primary,
      closingQuestion: closingProduct?.closingQuestion ?? "",
      resonatedOptions: [...new Set(chosen.flatMap((p) => p.resonatedOptions))],
    },
    products: chosen,
    steps,
    cut,
    plan,
    discovery: uniqueBy(byOrder(slugs, visible(questionRows), (q) => q.productSlug), (q) => norm(q.question)),
    objections: uniqueBy(byOrder(slugs, visible(objectionRows), (o) => o.productSlug), (o) => norm(o.question)),
    competitors: uniqueBy(byOrder(slugs, visible(competitorRows), (c) => c.productSlug), (c) => c.competitorKey),
  };
}

/** The slugs and meeting length a demo session was created with; older demos have no productSlugs. */
export function demoPlanInput(demo: { productSlug: string; productSlugs: string[]; meetingMinutes: number | null }) {
  return {
    productSlugs: demo.productSlugs.length ? demo.productSlugs : [demo.productSlug],
    meetingMinutes: demo.meetingMinutes as MeetingLength | null,
  };
}

/** A display name for a solution: "Netwrix Auditor · Entra ID" for a component, else its name. */
export const productDisplayName = (p: Pick<Product, "family" | "moduleLabel" | "name">) =>
  p.moduleLabel ? `${p.family} · ${p.moduleLabel}` : p.name;
