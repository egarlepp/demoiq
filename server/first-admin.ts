import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { count, sql } from "drizzle-orm";
import { users } from "@shared/schema";
import type { Db } from "./db";
import { writeAudit } from "./lib/audit";
import { hashPassword, normalizeEmail } from "./lib/crypto";

/**
 * First run: while DemoIQ has no users, the first visitor sees a setup screen and creates the first admin. Until then a
 * freshly deployed, publicly reachable DemoIQ could be claimed by anyone, so the screen also asks for a setup code that
 * only someone who can read the server log has (or SETUP_TOKEN, when set). Once a user exists, setup is closed for good.
 */
export class SetupGate {
  private announced = false;

  constructor(readonly token: string = SetupGate.randomToken()) {}

  static randomToken(): string {
    // 16 characters from an unambiguous alphabet, shown as four groups of four.
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = randomBytes(16);
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
    return chars.match(/.{4}/g)!.join("-");
  }

  /** Case, spaces and dashes don't matter when the code is typed in. */
  matches(candidate: string): boolean {
    const norm = (s: string) => createHash("sha256").update(s.replace(/[\s-]/g, "").toUpperCase()).digest();
    return timingSafeEqual(norm(candidate), norm(this.token));
  }

  /** Prints the code once per process, when someone first needs it. */
  announce(log: (msg: string) => void = console.log): void {
    if (this.announced) return;
    this.announced = true;
    log(
      `[setup] DemoIQ has no users yet. Open DemoIQ in a browser to create the first admin; setup code: ${this.token}`,
    );
  }
}

export async function hasUsers(db: Db): Promise<boolean> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users);
  return n > 0;
}

export interface FirstAdmin {
  email: string;
  password: string;
  displayName?: string;
}

/**
 * Creates the first admin when there are no users, or returns null when someone got there first. An advisory lock
 * makes two setups at the same moment create one admin, not two.
 */
export async function createFirstAdmin(
  db: Db,
  admin: FirstAdmin,
  ip?: string,
): Promise<{ id: string; email: string } | null> {
  const email = normalizeEmail(admin.email);
  const passwordHash = await hashPassword(admin.password);
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('demoiq.first_admin'))`);
    const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(users);
    if (n > 0) return null;
    const [row] = await tx
      .insert(users)
      .values({
        email,
        displayName: admin.displayName?.trim() || email,
        role: "admin",
        passwordHash,
      })
      .returning({ id: users.id, email: users.email });
    return row ?? null;
  });
  if (created)
    await writeAudit(db, created, { action: "user.setup_admin", targetType: "user", targetId: created.id }, ip);
  return created;
}
