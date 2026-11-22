import { count } from "drizzle-orm";
import { users } from "@shared/schema";
import type { Db } from "./db";
import type { Env } from "./env";
import { writeAudit } from "./lib/audit";
import { hashPassword, normalizeEmail } from "./lib/crypto";

/** Creates the first admin from BOOTSTRAP_ADMIN_* when the users table is empty. Never touches an existing install. */
export async function bootstrapAdmin(db: Db, env: Env): Promise<"created" | "skipped" | "missing"> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users);
  if (n > 0) return "skipped";
  if (!env.BOOTSTRAP_ADMIN_EMAIL || !env.BOOTSTRAP_ADMIN_PASSWORD) return "missing";
  const email = normalizeEmail(env.BOOTSTRAP_ADMIN_EMAIL);
  const [created] = await db
    .insert(users)
    .values({
      email,
      displayName: env.BOOTSTRAP_ADMIN_NAME ?? email,
      role: "admin",
      passwordHash: await hashPassword(env.BOOTSTRAP_ADMIN_PASSWORD),
    })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  if (!created) return "skipped";
  await writeAudit(db, null, { action: "user.bootstrap_admin", targetType: "user", targetId: created.id, detail: { email } });
  return "created";
}
