import { eq } from "drizzle-orm";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { users } from "@shared/schema";
import type { Db } from "../db";
import { createFirstAdmin, hasUsers, type SetupGate } from "../first-admin";
import { HttpError, ok, parseBody } from "../lib/http";

const setupBody = z.object({
  token: z.string().trim().min(1, "Enter the setup code").max(100),
  displayName: z.string().trim().max(200).default(""),
  email: z.string().trim().email().max(320),
  password: z.string().min(12, "Use at least 12 characters").max(1024),
});

/** First-run setup: create the first admin, then the route closes for good. */
export function setupRouter(db: Db, gate: SetupGate): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      data: null,
      error: {
        code: "rate_limited",
        message: "Too many attempts. Try again in 15 minutes.",
      },
    },
  });

  router.get("/status", async (_req, res) => {
    const needsSetup = !(await hasUsers(db));
    if (needsSetup) gate.announce();
    ok(res, { needsSetup });
  });

  router.post("/", limiter, async (req, res) => {
    if (await hasUsers(db)) throw new HttpError(409, "already_set_up", "DemoIQ is already set up. Sign in instead.");
    const body = parseBody(setupBody, req.body);
    if (!gate.matches(body.token)) {
      throw new HttpError(403, "bad_setup_code", "That setup code isn't right. Copy it from DemoIQ's log.");
    }
    const created = await createFirstAdmin(db, body, req.ip);
    if (!created) throw new HttpError(409, "already_set_up", "DemoIQ is already set up. Sign in instead.");

    await new Promise<void>((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
    req.session.userId = created.id;
    const [user] = await db.select().from(users).where(eq(users.id, created.id)).limit(1);
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, created.id));
    ok(
      res,
      {
        id: user!.id,
        email: user!.email,
        displayName: user!.displayName,
        role: user!.role,
      },
      201,
    );
  });

  return router;
}
