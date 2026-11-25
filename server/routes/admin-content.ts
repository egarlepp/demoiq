import { and, asc, desc, eq, inArray, max, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { Router, type Request } from "express";
import { z } from "zod";
import { CONTENT_SCHEMAS, SLUG_KEYED, contentStatus, reorderBody } from "@shared/admin-content";
import {
  CONTENT_TYPES,
  competitorCards,
  contentVersions,
  demoSteps,
  discoveryQuestions,
  kbEntries,
  objections,
  pains,
  personas,
  products,
  type ContentType,
} from "@shared/schema";
import { requireRole } from "../auth/middleware";
import type { Db } from "../db";
import { auditFromRequest } from "../lib/audit";
import { HttpError, ok, parseBody } from "../lib/http";

type Row = Record<string, unknown>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

interface Entry {
  table: PgTable;
  key: AnyPgColumn;
  keyName: "slug" | "id";
  /** Column holding the item's order: per product for scoped types, global otherwise. */
  order?: AnyPgColumn;
  orderName?: "position" | "sortOrder";
  productSlug?: AnyPgColumn;
  status: AnyPgColumn;
  fallbackOrder: AnyPgColumn;
}

const REGISTRY: Record<ContentType, Entry> = {
  product: { table: products, key: products.slug, keyName: "slug", order: products.sortOrder, orderName: "sortOrder", status: products.status, fallbackOrder: products.name },
  step: {
    table: demoSteps,
    key: demoSteps.id,
    keyName: "id",
    order: demoSteps.position,
    orderName: "position",
    productSlug: demoSteps.productSlug,
    status: demoSteps.status,
    fallbackOrder: demoSteps.title,
  },
  discovery: {
    table: discoveryQuestions,
    key: discoveryQuestions.id,
    keyName: "id",
    order: discoveryQuestions.position,
    orderName: "position",
    productSlug: discoveryQuestions.productSlug,
    status: discoveryQuestions.status,
    fallbackOrder: discoveryQuestions.question,
  },
  objection: {
    table: objections,
    key: objections.id,
    keyName: "id",
    order: objections.position,
    orderName: "position",
    productSlug: objections.productSlug,
    status: objections.status,
    fallbackOrder: objections.question,
  },
  competitor: {
    table: competitorCards,
    key: competitorCards.id,
    keyName: "id",
    order: competitorCards.position,
    orderName: "position",
    productSlug: competitorCards.productSlug,
    status: competitorCards.status,
    fallbackOrder: competitorCards.competitorLabel,
  },
  kb: { table: kbEntries, key: kbEntries.id, keyName: "id", status: kbEntries.status, fallbackOrder: kbEntries.question },
  persona: { table: personas, key: personas.slug, keyName: "slug", order: personas.sortOrder, orderName: "sortOrder", status: personas.status, fallbackOrder: personas.label },
  pain: { table: pains, key: pains.slug, keyName: "slug", order: pains.sortOrder, orderName: "sortOrder", status: pains.status, fallbackOrder: pains.label },
};

/** Fields an admin can never change after creation: keys, and the product a scoped item belongs to. */
const IMMUTABLE = ["slug", "productSlug"] as const;
/** Row fields that are not content and are never restored from a snapshot. */
const SYSTEM_FIELDS = new Set(["id", "slug", "productSlug", "position", "sortOrder", "createdAt", "updatedAt", "updatedBy", "ownerId"]);
/** Restoring brings back content only; publish state, review stamp and the CriteriaIQ link stay as they are now. */
const NOT_RESTORED = new Set([...SYSTEM_FIELDS, "status", "reviewedAt", "criteriaiqRef"]);

const typeParam = z.enum(CONTENT_TYPES);
const keyParam = z.string().trim().min(1).max(100);

function parseType(req: Request): { type: ContentType; entry: Entry } {
  const type = typeParam.safeParse(req.params.type);
  if (!type.success) throw new HttpError(404, "unknown_content_type", `Unknown content type "${String(req.params.type)}"`);
  return { type: type.data, entry: REGISTRY[type.data] };
}

function keyMatches(entry: Entry, key: string): SQL {
  if (entry.keyName === "id" && !z.string().uuid().safeParse(key).success) throw new HttpError(404, "not_found", "Item not found");
  return eq(entry.key, key);
}

async function loadItem(db: Db | Tx, entry: Entry, key: string): Promise<Row> {
  const [row] = await db.select().from(entry.table).where(keyMatches(entry, key)).limit(1);
  if (!row) throw new HttpError(404, "not_found", "Item not found");
  return row as Row;
}

async function assertProducts(db: Db | Tx, slugs: string[]): Promise<void> {
  const unique = [...new Set(slugs)];
  if (!unique.length) return;
  const found = await db.select({ slug: products.slug }).from(products).where(inArray(products.slug, unique));
  const missing = unique.filter((s) => !found.some((f) => f.slug === s));
  if (missing.length) throw new HttpError(400, "unknown_product", `Unknown products: ${missing.join(", ")}`);
}

export async function recordVersion(tx: Tx, req: Request, type: ContentType, row: Row, action: string, keyName: "slug" | "id"): Promise<number> {
  const contentId = String(row[keyName]);
  const [{ latest } = { latest: null }] = await tx
    .select({ latest: max(contentVersions.version) })
    .from(contentVersions)
    .where(and(eq(contentVersions.contentType, type), eq(contentVersions.contentId, contentId)));
  const version = (latest ?? 0) + 1;
  await tx.insert(contentVersions).values({
    contentType: type,
    contentId,
    version,
    action,
    snapshot: JSON.parse(JSON.stringify(row)) as Record<string, unknown>,
    actorId: req.user!.id,
    actorEmail: req.user!.email,
  });
  return version;
}

/**
 * Items imported from the starter content have no history. Before their first change,
 * store the row as it was so the original can always be restored.
 */
export async function ensureBaseline(tx: Tx, type: ContentType, row: Row, keyName: "slug" | "id"): Promise<void> {
  const contentId = String(row[keyName]);
  const [existing] = await tx
    .select({ id: contentVersions.id })
    .from(contentVersions)
    .where(and(eq(contentVersions.contentType, type), eq(contentVersions.contentId, contentId)))
    .limit(1);
  if (existing) return;
  await tx.insert(contentVersions).values({
    contentType: type,
    contentId,
    version: 1,
    action: "original",
    snapshot: JSON.parse(JSON.stringify(row)) as Record<string, unknown>,
    actorId: null,
    actorEmail: null,
  });
}

export function adminContentRouter(db: Db): Router {
  const router = Router();
  router.use(requireRole("admin"));

  router.get("/:type", async (req, res) => {
    const { entry } = parseType(req);
    const product = req.query.product === undefined ? undefined : z.string().max(100).parse(req.query.product);
    const status = req.query.status === undefined ? undefined : contentStatus.parse(req.query.status);
    const filters: SQL[] = [];
    if (product && entry.productSlug) filters.push(eq(entry.productSlug, product));
    if (status) filters.push(eq(entry.status, status));
    const order = entry.order ? [asc(entry.order), asc(entry.fallbackOrder)] : [asc(entry.fallbackOrder)];
    const rows = await db
      .select()
      .from(entry.table)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(...order);
    ok(res, rows);
  });

  router.get("/:type/:key", async (req, res) => {
    const { entry } = parseType(req);
    ok(res, await loadItem(db, entry, keyParam.parse(req.params.key)));
  });

  router.post("/:type", async (req, res) => {
    const { type, entry } = parseType(req);
    const { markReviewed, status, ...data } = parseBody(CONTENT_SCHEMAS[type] as z.ZodType<Row & { markReviewed?: true; status?: string }>, req.body);
    const productSlugs = [
      ...(typeof data.productSlug === "string" ? [data.productSlug] : []),
      ...(Array.isArray(data.productSlugs) ? (data.productSlugs as string[]) : []),
    ];

    const created = await db.transaction(async (tx) => {
      await assertProducts(tx, productSlugs);
      if (SLUG_KEYED.includes(type)) {
        const [taken] = await tx.select({ k: entry.key }).from(entry.table).where(eq(entry.key, data.slug as string)).limit(1);
        if (taken) throw new HttpError(409, "slug_taken", `"${String(data.slug)}" is already used`);
      }
      const values: Row = { ...data, status: status ?? "draft", updatedBy: req.user!.id, ownerId: req.user!.id };
      if (markReviewed) values.reviewedAt = new Date();
      if (entry.order && entry.orderName) {
        const scope = entry.productSlug ? eq(entry.productSlug, data.productSlug as string) : undefined;
        const [{ top } = { top: null }] = await tx.select({ top: max(entry.order) }).from(entry.table).where(scope);
        values[entry.orderName] = (typeof top === "number" ? top : -1) + 1;
      }
      const [row] = (await tx.insert(entry.table).values(values as never).returning()) as Row[];
      await recordVersion(tx, req, type, row!, "create", entry.keyName);
      return row!;
    });
    await auditFromRequest(db, req, { action: "content.create", targetType: type, targetId: String(created[entry.keyName]) });
    ok(res, created, 201);
  });

  router.put("/:type/:key", async (req, res) => {
    const { type, entry } = parseType(req);
    const key = keyParam.parse(req.params.key);
    const { markReviewed, status, ...data } = parseBody(CONTENT_SCHEMAS[type] as z.ZodType<Row & { markReviewed?: true; status?: string }>, req.body);

    const updated = await db.transaction(async (tx) => {
      const existing = await loadItem(tx, entry, key);
      await ensureBaseline(tx, type, existing, entry.keyName);
      for (const field of IMMUTABLE) {
        if (field in data && data[field] !== existing[field]) {
          throw new HttpError(400, "immutable_field", `${field} cannot be changed after creation; create a new item instead`);
        }
      }
      if (Array.isArray(data.productSlugs)) await assertProducts(tx, data.productSlugs as string[]);
      const values: Row = { ...data, updatedBy: req.user!.id, updatedAt: new Date() };
      if (status) values.status = status;
      if (markReviewed) values.reviewedAt = new Date();
      for (const field of IMMUTABLE) delete values[field];
      const [row] = (await tx.update(entry.table).set(values as never).where(eq(entry.key, key)).returning()) as Row[];
      await recordVersion(tx, req, type, row!, status && status !== existing.status ? `update+${status}` : "update", entry.keyName);
      return row!;
    });
    await auditFromRequest(db, req, { action: "content.update", targetType: type, targetId: key });
    ok(res, updated);
  });

  /** Publish, unpublish (draft) or retire without resending the whole item. */
  router.post("/:type/:key/status", async (req, res) => {
    const { type, entry } = parseType(req);
    const key = keyParam.parse(req.params.key);
    const { status } = parseBody(z.object({ status: contentStatus }), req.body);
    const updated = await db.transaction(async (tx) => {
      await ensureBaseline(tx, type, await loadItem(tx, entry, key), entry.keyName);
      const [row] = (await tx
        .update(entry.table)
        .set({ status, updatedBy: req.user!.id, updatedAt: new Date() } as never)
        .where(eq(entry.key, key))
        .returning()) as Row[];
      await recordVersion(tx, req, type, row!, status, entry.keyName);
      return row!;
    });
    await auditFromRequest(db, req, { action: `content.${status}`, targetType: type, targetId: key });
    ok(res, updated);
  });

  router.post("/:type/:key/reviewed", async (req, res) => {
    const { type, entry } = parseType(req);
    const key = keyParam.parse(req.params.key);
    await loadItem(db, entry, key);
    const [row] = (await db
      .update(entry.table)
      .set({ reviewedAt: new Date(), updatedBy: req.user!.id } as never)
      .where(eq(entry.key, key))
      .returning()) as Row[];
    await auditFromRequest(db, req, { action: "content.reviewed", targetType: type, targetId: key });
    ok(res, row);
  });

  /** Sets the order of items to the order of `ids`. Scoped types reorder within one product. */
  router.post("/:type/reorder", async (req, res) => {
    const { type, entry } = parseType(req);
    if (!entry.order || !entry.orderName) throw new HttpError(400, "not_orderable", `${type} items have no manual order`);
    const { productSlug, ids } = parseBody(reorderBody, req.body);
    if (entry.productSlug && !productSlug) throw new HttpError(400, "product_required", "productSlug is required");
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "duplicate_ids", "ids must be unique");

    await db.transaction(async (tx) => {
      const scope = entry.productSlug ? eq(entry.productSlug, productSlug!) : undefined;
      const current = (await tx.select({ k: entry.key }).from(entry.table).where(scope)) as { k: string }[];
      const known = new Set(current.map((c) => c.k));
      if (ids.length !== known.size || !ids.every((id) => known.has(id))) {
        throw new HttpError(400, "ids_mismatch", "ids must list every item exactly once");
      }
      // Two passes so the (product, position) unique index never sees a duplicate mid-update.
      for (const [i, id] of ids.entries()) {
        await tx.update(entry.table).set({ [entry.orderName!]: -(i + 1) } as never).where(eq(entry.key, id));
      }
      for (const [i, id] of ids.entries()) {
        await tx.update(entry.table).set({ [entry.orderName!]: i, updatedAt: new Date() } as never).where(eq(entry.key, id));
      }
    });
    await auditFromRequest(db, req, { action: "content.reorder", targetType: type, detail: { productSlug, count: ids.length } });
    ok(res, { reordered: ids.length });
  });

  router.get("/:type/:key/versions", async (req, res) => {
    const { type } = parseType(req);
    const key = keyParam.parse(req.params.key);
    ok(
      res,
      await db
        .select()
        .from(contentVersions)
        .where(and(eq(contentVersions.contentType, type), eq(contentVersions.contentId, key)))
        .orderBy(desc(contentVersions.version))
        .limit(200),
    );
  });

  /** Copies an earlier version's content fields back onto the item, as a new version. */
  router.post("/:type/:key/versions/:version/restore", async (req, res) => {
    const { type, entry } = parseType(req);
    const key = keyParam.parse(req.params.key);
    const version = z.coerce.number().int().min(1).parse(req.params.version);
    const restored = await db.transaction(async (tx) => {
      await loadItem(tx, entry, key);
      const [snap] = await tx
        .select()
        .from(contentVersions)
        .where(and(eq(contentVersions.contentType, type), eq(contentVersions.contentId, key), eq(contentVersions.version, version)))
        .limit(1);
      if (!snap) throw new HttpError(404, "version_not_found", `Version ${version} not found`);
      const values: Row = {};
      for (const [field, value] of Object.entries(snap.snapshot)) {
        if (!NOT_RESTORED.has(field)) values[field] = value;
      }
      if (Array.isArray(values.productSlugs)) {
        await assertProducts(tx, values.productSlugs as string[]);
      }
      const [row] = (await tx
        .update(entry.table)
        .set({ ...values, updatedBy: req.user!.id, updatedAt: new Date() } as never)
        .where(eq(entry.key, key))
        .returning()) as Row[];
      await recordVersion(tx, req, type, row!, `restore v${version}`, entry.keyName);
      return row!;
    });
    await auditFromRequest(db, req, { action: "content.restore", targetType: type, targetId: key, detail: { version } });
    ok(res, restored);
  });

  return router;
}
