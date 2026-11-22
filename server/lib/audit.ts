import type { Request } from "express";
import { auditLog } from "@shared/schema";
import type { Db } from "../db";

export interface AuditEntry {
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
}

type Writer = Pick<Db, "insert">;

export async function writeAudit(
  db: Writer,
  actor: { id: string; email: string } | null,
  entry: AuditEntry,
  ip?: string,
): Promise<void> {
  await db.insert(auditLog).values({
    actorId: actor?.id ?? null,
    actorEmail: actor?.email ?? null,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    detail: entry.detail ?? {},
    ip: ip ?? null,
  });
}

export function auditFromRequest(db: Writer, req: Request, entry: AuditEntry): Promise<void> {
  return writeAudit(db, req.user ? { id: req.user.id, email: req.user.email } : null, entry, req.ip);
}
