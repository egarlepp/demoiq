import { eq } from "drizzle-orm";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { roleAtLeast, type Role } from "@shared/roles";
import { users } from "@shared/schema";
import type { Db } from "../db";
import { HttpError } from "../lib/http";

/**
 * Resolves the session's user on every request, so a role change or a disabled
 * account takes effect immediately rather than when the session expires.
 */
export function loadUser(db: Db): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const userId = req.session?.userId;
    if (!userId) return next();
    const [row] = await db
      .select({ id: users.id, email: users.email, displayName: users.displayName, role: users.role, disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row || row.disabledAt) {
      await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
      return next();
    }
    req.user = { id: row.id, email: row.email, displayName: row.displayName, role: row.role };
    next();
  };
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) throw new HttpError(401, "unauthenticated", "Sign in required");
  next();
};

export function requireRole(role: Role): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) throw new HttpError(401, "unauthenticated", "Sign in required");
    if (!roleAtLeast(req.user.role, role)) throw new HttpError(403, "forbidden", `Requires the ${role} role`);
    next();
  };
}
