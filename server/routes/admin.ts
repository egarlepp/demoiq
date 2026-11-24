import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { ROLES } from "@shared/roles";
import { auditLog, users } from "@shared/schema";
import { isSettingKey } from "@shared/settings-registry";
import { requireRole } from "../auth/middleware";
import { clearDemoTypesCache } from "../integrations/impactiq";
import type { Db } from "../db";
import { auditFromRequest } from "../lib/audit";
import { hashPassword, normalizeEmail } from "../lib/crypto";
import { HttpError, ok, parseBody } from "../lib/http";
import { listSettings, saveSetting } from "../lib/settings";

const publicUser = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  role: users.role,
  disabledAt: users.disabledAt,
  lastLoginAt: users.lastLoginAt,
  ssoProvider: users.ssoProvider,
  hasPassword: sql<boolean>`${users.passwordHash} is not null`,
  createdAt: users.createdAt,
};

const createUserBody = z.object({
  email: z.string().trim().email().max(320),
  displayName: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
  password: z.string().min(12, "at least 12 characters").max(1024),
});

const updateUserBody = z
  .object({
    displayName: z.string().trim().min(1).max(200).optional(),
    role: z.enum(ROLES).optional(),
    disabled: z.boolean().optional(),
    password: z.string().min(12, "at least 12 characters").max(1024).optional(),
    /** Detach the single sign-on identity, e.g. after a wrong link or an IdP account change. */
    unlinkSso: z.literal(true).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");

const idParam = z.string().uuid();

export function adminRouter(db: Db, encryptionKey: Buffer): Router {
  const router = Router();
  router.use(requireRole("admin"));

  // ── Users ──
  router.get("/users", async (_req, res) => {
    ok(res, await db.select(publicUser).from(users).orderBy(users.displayName));
  });

  router.post("/users", async (req, res) => {
    const body = parseBody(createUserBody, req.body);
    const email = normalizeEmail(body.email);
    const [created] = await db
      .insert(users)
      .values({ email, displayName: body.displayName, role: body.role, passwordHash: await hashPassword(body.password) })
      .onConflictDoNothing({ target: users.email })
      .returning(publicUser);
    if (!created) throw new HttpError(409, "email_taken", "A user with that email already exists");
    await auditFromRequest(db, req, { action: "user.create", targetType: "user", targetId: created.id, detail: { email, role: body.role } });
    ok(res, created, 201);
  });

  router.patch("/users/:id", async (req, res) => {
    const id = idParam.parse(req.params.id);
    const body = parseBody(updateUserBody, req.body);
    const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) throw new HttpError(404, "not_found", "User not found");

    const losesAdmin = existing.role === "admin" && ((body.role && body.role !== "admin") || body.disabled === true);
    if (losesAdmin) {
      const [other] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, "admin"), ne(users.id, id), isNull(users.disabledAt)))
        .limit(1);
      if (!other) throw new HttpError(409, "last_admin", "At least one active admin must remain");
    }

    const [updated] = await db
      .update(users)
      .set({
        ...(body.displayName !== undefined && { displayName: body.displayName }),
        ...(body.role !== undefined && { role: body.role }),
        ...(body.disabled !== undefined && { disabledAt: body.disabled ? new Date() : null }),
        ...(body.password !== undefined && { passwordHash: await hashPassword(body.password) }),
        ...(body.unlinkSso && { ssoProvider: null, ssoExternalId: null }),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning(publicUser);
    await auditFromRequest(db, req, {
      action: "user.update",
      targetType: "user",
      targetId: id,
      detail: { ...body, password: body.password ? "(changed)" : undefined },
    });
    ok(res, updated);
  });

  // ── Settings ──
  router.get("/settings", async (_req, res) => {
    ok(res, await listSettings(db));
  });

  router.put("/settings/:key", async (req, res) => {
    const key = String(req.params.key);
    if (!isSettingKey(key)) throw new HttpError(404, "unknown_setting", `Unknown setting "${key}"`);
    const body = parseBody(z.object({ value: z.unknown() }), req.body);
    await saveSetting(db, key, body.value ?? null, { encryptionKey, actorId: req.user!.id });
    // New ImpactIQ settings can change the demo types every presenter sees.
    if (key.startsWith("impactiq.")) clearDemoTypesCache();
    await auditFromRequest(db, req, { action: body.value === null ? "setting.clear" : "setting.update", targetType: "setting", targetId: key });
    ok(res, (await listSettings(db)).find((s) => s.key === key));
  });

  // ── Audit log ──
  router.get("/audit", async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(500).default(100).parse(req.query.limit);
    ok(res, await db.select().from(auditLog).orderBy(desc(auditLog.at)).limit(limit));
  });

  return router;
}
