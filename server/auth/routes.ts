import { eq } from "drizzle-orm";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { users } from "@shared/schema";
import type { Db } from "../db";
import { writeAudit } from "../lib/audit";
import { dummyPasswordHash, normalizeEmail, verifyPassword } from "../lib/crypto";
import { HttpError, ok, parseBody } from "../lib/http";
import { SESSION_COOKIE } from "./session";

const loginBody = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(1024),
});

export function authRouter(db: Db): Router {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { data: null, error: { code: "rate_limited", message: "Too many sign-in attempts. Try again in 15 minutes." } },
  });

  router.post("/login", loginLimiter, async (req, res) => {
    const { email, password } = parseBody(loginBody, req.body);
    const normalized = normalizeEmail(email);
    const [user] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);

    // Always run one scrypt verification so response time doesn't reveal whether the account exists.
    const valid = await verifyPassword(password, user?.passwordHash ?? (await dummyPasswordHash()));
    if (!user || !user.passwordHash || !valid || user.disabledAt) {
      await writeAudit(db, null, { action: "auth.login_failed", detail: { email: normalized } }, req.ip);
      throw new HttpError(401, "invalid_credentials", "Email or password is incorrect");
    }

    await new Promise<void>((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
    req.session.userId = user.id;
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await writeAudit(db, { id: user.id, email: user.email }, { action: "auth.login" }, req.ip);
    ok(res, { id: user.id, email: user.email, displayName: user.displayName, role: user.role });
  });

  router.post("/logout", async (req, res) => {
    const actor = req.user;
    await new Promise<void>((resolve) => (req.session ? req.session.destroy(() => resolve()) : resolve()));
    res.clearCookie(SESSION_COOKIE);
    if (actor) await writeAudit(db, { id: actor.id, email: actor.email }, { action: "auth.logout" }, req.ip);
    ok(res, { signedOut: true });
  });

  router.get("/me", (req, res) => {
    ok(res, req.user ?? null);
  });

  return router;
}
