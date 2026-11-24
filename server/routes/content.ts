import { and, asc, eq, inArray } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { roleAtLeast } from "@shared/roles";
import {
  competitorCards,
  demoSteps,
  discoveryQuestions,
  kbEntries,
  objections,
  pains,
  personas,
  products,
  type ContentStatus,
} from "@shared/schema";
import { requireAuth } from "../auth/middleware";
import type { Db } from "../db";
import { HttpError, ok } from "../lib/http";

/** Admins see drafts too (to preview them); everyone else sees published content only. */
function visibleStatuses(req: Request): ContentStatus[] {
  return req.user && roleAtLeast(req.user.role, "admin") ? ["draft", "published"] : ["published"];
}

const slugParam = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);

export function contentRouter(db: Db): Router {
  const router = Router();
  router.use(requireAuth);

  /** Everything the setup screen needs: product families and modules, personas, pains. */
  router.get("/catalog", async (req, res) => {
    const statuses = visibleStatuses(req);
    const [productRows, personaRows, painRows] = await Promise.all([
      db
        .select({
          slug: products.slug,
          name: products.name,
          tagline: products.tagline,
          family: products.family,
          moduleLabel: products.moduleLabel,
          icon: products.icon,
          iconColor: products.iconColor,
          image: products.image,
          status: products.status,
        })
        .from(products)
        .where(inArray(products.status, statuses))
        .orderBy(asc(products.sortOrder), asc(products.name)),
      db
        .select({ slug: personas.slug, label: personas.label, group: personas.groupLabel })
        .from(personas).where(inArray(personas.status, statuses)).orderBy(asc(personas.sortOrder)),
      db
        .select({ slug: pains.slug, label: pains.label, productSlugs: pains.productSlugs })
        .from(pains).where(inArray(pains.status, statuses)).orderBy(asc(pains.sortOrder)),
    ]);
    ok(res, { products: productRows, personas: personaRows, pains: painRows });
  });

  /** One product's full demo package: steps, discovery, objections and competitor cards. */
  router.get("/products/:slug", async (req, res) => {
    const slug = slugParam.parse(req.params.slug);
    const statuses = visibleStatuses(req);
    const [product] = await db
      .select()
      .from(products)
      .where(and(eq(products.slug, slug), inArray(products.status, statuses)))
      .limit(1);
    if (!product) throw new HttpError(404, "not_found", "Solution not found");

    const [steps, discovery, objectionRows, competitors] = await Promise.all([
      db.select().from(demoSteps).where(and(eq(demoSteps.productSlug, slug), inArray(demoSteps.status, statuses))).orderBy(asc(demoSteps.position)),
      db
        .select()
        .from(discoveryQuestions)
        .where(and(eq(discoveryQuestions.productSlug, slug), inArray(discoveryQuestions.status, statuses)))
        .orderBy(asc(discoveryQuestions.position)),
      db.select().from(objections).where(and(eq(objections.productSlug, slug), inArray(objections.status, statuses))).orderBy(asc(objections.position)),
      db
        .select()
        .from(competitorCards)
        .where(and(eq(competitorCards.productSlug, slug), inArray(competitorCards.status, statuses)))
        .orderBy(asc(competitorCards.position)),
    ]);
    ok(res, { product, steps, discovery, objections: objectionRows, competitors });
  });

  /** Rescue Me knowledge base, optionally narrowed to entries that apply to one product. */
  router.get("/kb", async (req, res) => {
    const product = req.query.product === undefined ? undefined : slugParam.parse(req.query.product);
    const rows = await db.select().from(kbEntries).where(inArray(kbEntries.status, visibleStatuses(req))).orderBy(asc(kbEntries.question));
    ok(res, product ? rows.filter((r) => r.productSlugs.length === 0 || r.productSlugs.includes(product)) : rows);
  });

  return router;
}
