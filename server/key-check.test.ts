import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docSources, settings, ssoConfigs } from "@shared/schema";
import { createDb, runMigrations, type Db } from "./db";
import { checkEncryptionKey, EncryptionKeyChangedError } from "./key-check";
import { encryptSecret } from "./lib/crypto";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("checkEncryptionKey", () => {
  let db: Db;
  let close: () => Promise<void>;
  const oldKey = randomBytes(32);
  const newKey = randomBytes(32);

  beforeAll(async () => {
    const created = createDb(url!);
    db = created.db;
    close = () => created.pool.end();
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await runMigrations(db);
  });
  afterAll(async () => {
    await close?.();
  });

  it("records the key on the first start and accepts it afterwards", async () => {
    expect(await checkEncryptionKey(db, oldKey, { acceptNewKey: false })).toBe("recorded");
    expect(await checkEncryptionKey(db, oldKey, { acceptNewKey: false })).toBe("ok");
  });

  it("refuses a different key while secrets encrypted with the old one exist", async () => {
    await db.insert(settings).values({
      key: "ai.apiKey",
      value: null,
      secret: encryptSecret("sk-old", oldKey),
    });
    await db.insert(ssoConfigs).values({
      provider: "okta",
      enabled: true,
      clientSecret: encryptSecret("cs", oldKey),
    });
    await expect(checkEncryptionKey(db, newKey, { acceptNewKey: false })).rejects.toBeInstanceOf(
      EncryptionKeyChangedError,
    );
    // Nothing was changed by the refusal.
    expect(await checkEncryptionKey(db, oldKey, { acceptNewKey: false })).toBe("ok");
  });

  it("with ACCEPT_NEW_ENCRYPTION_KEY, clears the unreadable secrets and moves to the new key", async () => {
    expect(await checkEncryptionKey(db, newKey, { acceptNewKey: true })).toBe("reset");
    const [setting] = await db.select().from(settings);
    expect(setting?.secret).toBeNull();
    const [okta] = await db.select().from(ssoConfigs);
    expect(okta).toMatchObject({ clientSecret: null, enabled: false });
    expect(await db.select().from(docSources)).toHaveLength(0);
    expect(await checkEncryptionKey(db, newKey, { acceptNewKey: false })).toBe("ok");
  });

  it("just switches keys when nothing encrypted is stored", async () => {
    expect(await checkEncryptionKey(db, oldKey, { acceptNewKey: false })).toBe("replaced");
  });
});
