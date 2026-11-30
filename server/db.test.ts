/** First start against an empty Postgres server: the database is created, then left alone. Needs TEST_DATABASE_URL. */
import pg from "pg";
import { describe, expect, it } from "vitest";
import { ensureDatabase } from "./db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ensureDatabase", () => {
  it("creates a missing database once, then reports it ready", async () => {
    const target = new URL(url!);
    const name = `demoiq_ensure_${process.pid}`;
    target.pathname = `/${name}`;
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(name)}`);
      const logs: string[] = [];
      expect(await ensureDatabase(target.toString(), { log: (m) => logs.push(m) })).toBe("created");
      expect(logs).toContain(`[startup] created database ${name}`);
      expect(await ensureDatabase(target.toString())).toBe("ready");
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(name)}`);
      await admin.end();
    }
  });

  it("gives up on an unreachable server after the wait", async () => {
    const started = Date.now();
    await expect(ensureDatabase("postgres://x:y@127.0.0.1:1/none", { waitMs: 3_000, log: () => undefined })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
