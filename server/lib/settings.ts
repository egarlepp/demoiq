import { eq } from "drizzle-orm";
import { SETTINGS, type SettingKey } from "@shared/settings-registry";
import { settings } from "@shared/schema";
import type { Db } from "../db";
import { decryptSecret, encryptSecret } from "./crypto";

export interface SettingView {
  key: SettingKey;
  label: string;
  secret: boolean;
  /** Plain value for non-secret settings; always null for secrets. */
  value: unknown;
  configured: boolean;
  updatedAt: string | null;
}

export async function listSettings(db: Db): Promise<SettingView[]> {
  const rows = await db.select().from(settings);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return (Object.keys(SETTINGS) as SettingKey[]).map((key) => {
    const def = SETTINGS[key];
    const row = byKey.get(key);
    return {
      key,
      label: def.label,
      secret: def.secret,
      value: def.secret ? null : (row?.value ?? null),
      configured: def.secret ? Boolean(row?.secret) : row?.value !== undefined && row?.value !== null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  });
}

/** Validates against the registry, encrypts secrets, and upserts. `null` clears the setting. */
export async function saveSetting(
  db: Db,
  key: SettingKey,
  raw: unknown,
  opts: { encryptionKey: Buffer; actorId: string },
): Promise<void> {
  const def = SETTINGS[key];
  if (raw === null) {
    await db.delete(settings).where(eq(settings.key, key));
    return;
  }
  const parsed: unknown = def.schema.parse(raw);
  const row = def.secret
    ? { value: null, secret: encryptSecret(String(parsed), opts.encryptionKey) }
    : { value: parsed, secret: null };
  await db
    .insert(settings)
    .values({ key, ...row, updatedBy: opts.actorId })
    .onConflictDoUpdate({ target: settings.key, set: { ...row, updatedBy: opts.actorId, updatedAt: new Date() } });
}

/** Server-side only: returns the decrypted secret or plain value for use by integrations. */
export async function readSetting(db: Db, key: SettingKey, encryptionKey: Buffer): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  if (!row) return null;
  if (SETTINGS[key].secret) return row.secret ? decryptSecret(row.secret, encryptionKey) : null;
  return row.value === null || row.value === undefined ? null : String(row.value);
}
