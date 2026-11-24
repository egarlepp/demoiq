import { eq, isNotNull, sql } from "drizzle-orm";
import { appMeta, docSources, settings, ssoConfigs } from "@shared/schema";
import type { Db } from "./db";
import { writeAudit } from "./lib/audit";
import { decryptSecret, encryptSecret } from "./lib/crypto";

/**
 * Catches a changed ENCRYPTION_KEY at startup, e.g. a redeploy that lost the data volume holding the generated key.
 * Without this, every stored API key and client secret would silently fail to decrypt.
 *
 * app_meta holds a known value encrypted with the key. If it no longer decrypts and something encrypted is stored,
 * DemoIQ refuses to start (EncryptionKeyChangedError, shown on the startup error page) until the old key is put back
 * or ACCEPT_NEW_ENCRYPTION_KEY=true clears the stored secrets.
 */

const CHECK_KEY = "encryption_key_check";
const CHECK_PLAINTEXT = "demoiq-encryption-key-check";

export class EncryptionKeyChangedError extends Error {
  constructor(readonly storedSecrets: number) {
    super(`ENCRYPTION_KEY doesn't match the key that encrypted ${storedSecrets} stored secret(s)`);
    this.name = "EncryptionKeyChangedError";
  }
}

function decrypts(payload: string, key: Buffer): boolean {
  try {
    return decryptSecret(payload, key) === CHECK_PLAINTEXT;
  } catch {
    return false;
  }
}

async function countStoredSecrets(db: Db): Promise<number> {
  const [a] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(settings)
    .where(isNotNull(settings.secret));
  const [b] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(ssoConfigs)
    .where(isNotNull(ssoConfigs.clientSecret));
  const [c] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(docSources)
    .where(isNotNull(docSources.token));
  return (a?.n ?? 0) + (b?.n ?? 0) + (c?.n ?? 0);
}

async function saveCheck(db: Db, key: Buffer): Promise<void> {
  const value = encryptSecret(CHECK_PLAINTEXT, key);
  await db
    .insert(appMeta)
    .values({ key: CHECK_KEY, value })
    .onConflictDoUpdate({
      target: appMeta.key,
      set: { value, updatedAt: new Date() },
    });
}

export type KeyCheckResult = "recorded" | "ok" | "replaced" | "reset";

export async function checkEncryptionKey(
  db: Db,
  key: Buffer,
  opts: { acceptNewKey: boolean },
): Promise<KeyCheckResult> {
  const [row] = await db.select().from(appMeta).where(eq(appMeta.key, CHECK_KEY)).limit(1);
  if (!row) {
    await saveCheck(db, key);
    return "recorded";
  }
  if (decrypts(row.value, key)) return "ok";

  const stored = await countStoredSecrets(db);
  if (stored === 0) {
    // Nothing was encrypted with the old key, so nothing is lost.
    await saveCheck(db, key);
    return "replaced";
  }
  if (!opts.acceptNewKey) throw new EncryptionKeyChangedError(stored);

  await db.transaction(async (tx) => {
    await tx.update(settings).set({ secret: null, updatedAt: new Date() }).where(isNotNull(settings.secret));
    // A provider without its client secret can't sign anyone in, so it's turned off until an admin re-enters it.
    await tx
      .update(ssoConfigs)
      .set({ clientSecret: null, enabled: false, updatedAt: new Date() })
      .where(isNotNull(ssoConfigs.clientSecret));
    await tx.update(docSources).set({ token: null, updatedAt: new Date() }).where(isNotNull(docSources.token));
  });
  await saveCheck(db, key);
  await writeAudit(db, null, {
    action: "system.encryption_key_reset",
    detail: { clearedSecrets: stored },
  });
  return "reset";
}
