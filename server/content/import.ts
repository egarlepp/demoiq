import { sql } from "drizzle-orm";
import {
  competitorCards,
  demoSteps,
  discoveryQuestions,
  kbEntries,
  objections,
  pains,
  personas,
  products,
} from "@shared/schema";
import type { SeedContent } from "@shared/seed-content";
import type { Db } from "../db";
import { writeAudit } from "../lib/audit";

export interface ImportResult {
  personas: number;
  pains: number;
  products: number;
  steps: number;
  discovery: number;
  objections: number;
  competitors: number;
  kb: number;
}

/**
 * Loads seed content inside one transaction. Additive only: rows that already exist
 * (same slug, same product + position, same KB question) are left untouched, so
 * re-running an import never overwrites edits made in the admin console.
 */
export async function importSeed(db: Db, seed: SeedContent, actor: { id: string; email: string } | null): Promise<ImportResult> {
  return db.transaction(async (tx) => {
    const n = (rows: unknown[]) => rows.length;
    const result: ImportResult = { personas: 0, pains: 0, products: 0, steps: 0, discovery: 0, objections: 0, competitors: 0, kb: 0 };

    if (seed.personas.length) {
      result.personas = n(
        await tx
          .insert(personas)
          .values(seed.personas.map((p, i) => ({ slug: p.slug, label: p.label, groupLabel: p.group, sortOrder: i })))
          .onConflictDoNothing()
          .returning({ slug: personas.slug }),
      );
    }
    if (seed.pains.length) {
      result.pains = n(
        await tx
          .insert(pains)
          .values(seed.pains.map((p, i) => ({ slug: p.slug, label: p.label, productSlugs: p.productSlugs, sortOrder: i })))
          .onConflictDoNothing()
          .returning({ slug: pains.slug }),
      );
    }

    for (const [i, p] of seed.products.entries()) {
      const inserted = await tx
        .insert(products)
        .values({
          slug: p.slug,
          name: p.name,
          tagline: p.tagline,
          family: p.family,
          moduleLabel: p.moduleLabel,
          closingQuestion: p.closingQuestion,
          resonatedOptions: p.resonatedOptions,
          icon: p.icon ?? null,
          iconColor: p.iconColor ?? null,
          sortOrder: i,
        })
        .onConflictDoNothing()
        .returning({ slug: products.slug });
      result.products += n(inserted);

      if (p.steps.length) {
        result.steps += n(
          await tx
            .insert(demoSteps)
            .values(p.steps.map((s, position) => ({ productSlug: p.slug, position, ...s })))
            .onConflictDoNothing()
            .returning({ id: demoSteps.id }),
        );
      }
      if (p.discovery.length) {
        result.discovery += n(
          await tx
            .insert(discoveryQuestions)
            .values(p.discovery.map((d, position) => ({ productSlug: p.slug, position, ...d })))
            .onConflictDoNothing()
            .returning({ id: discoveryQuestions.id }),
        );
      }
      if (p.objections.length) {
        result.objections += n(
          await tx
            .insert(objections)
            .values(p.objections.map((o, position) => ({ productSlug: p.slug, position, ...o })))
            .onConflictDoNothing()
            .returning({ id: objections.id }),
        );
      }
      if (p.competitors.length) {
        result.competitors += n(
          await tx
            .insert(competitorCards)
            .values(
              p.competitors.map((c, position) => ({
                productSlug: p.slug,
                position,
                competitorKey: c.key,
                competitorLabel: c.label,
                points: c.points,
              })),
            )
            .onConflictDoNothing()
            .returning({ id: competitorCards.id }),
        );
      }
    }

    const known = new Set(seed.products.map((p) => p.slug));
    const unknownPainProducts = seed.pains.flatMap((p) => p.productSlugs).filter((s) => !known.has(s));
    if (unknownPainProducts.length) {
      throw new Error(`Pains reference unknown products: ${[...new Set(unknownPainProducts)].join(", ")}`);
    }

    if (seed.kb.length) {
      const unknown = seed.kb.flatMap((k) => k.productSlugs).filter((s) => !known.has(s));
      if (unknown.length) throw new Error(`KB entries reference unknown products: ${[...new Set(unknown)].join(", ")}`);
      result.kb = n(
        await tx
          .insert(kbEntries)
          .values(seed.kb.map((k) => ({ ...k, productSlugs: k.productSlugs, keywords: k.keywords })))
          .onConflictDoNothing()
          .returning({ id: kbEntries.id }),
      );
    }

    await writeAudit(tx, actor, { action: "content.import", detail: { source: seed.source, ...result } });
    return result;
  });
}

/** True on a fresh install: no products and no roles yet, so the starter roles are loaded once, not after every restart. */
export async function contentIsEmpty(db: Db): Promise<boolean> {
  const res = await db.execute<{ empty: boolean }>(
    sql`select not exists (select 1 from ${products}) and not exists (select 1 from ${personas}) as empty`,
  );
  return Boolean(res.rows[0]?.empty);
}
