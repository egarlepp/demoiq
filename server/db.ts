import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "@shared/schema";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(databaseUrl: string): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, idleTimeoutMillis: 30_000 });
  pool.on("error", (err) => console.error("[db] idle client error:", err.message));
  return { db: drizzle(pool, { schema }), pool };
}

/** The migrations folder sits at the repo root in dev and next to dist/ in the Docker image. */
export function migrationsFolder(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, here.includes(`${path.sep}dist${path.sep}`) ? "../../migrations" : "../migrations");
}

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: migrationsFolder() });
}

/** Errors that mean "Postgres isn't up yet": worth waiting for on first start. */
const TRANSIENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ECONNRESET", "57P03"]);

function errCode(err: unknown): string | undefined {
  return err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gets the database ready before migrations run: waits for the Postgres server to accept
 * connections (a fresh container can take a while), then creates the database named in the
 * URL when it doesn't exist yet. Needs a user allowed to CREATE DATABASE for that last step;
 * otherwise create the database once by hand.
 */
export async function ensureDatabase(databaseUrl: string, opts: { waitMs?: number; log?: (msg: string) => void } = {}): Promise<"ready" | "created"> {
  const waitMs = opts.waitMs ?? 90_000;
  const log = opts.log ?? ((m: string) => console.log(m));
  const deadline = Date.now() + waitMs;
  let announced = false;
  for (;;) {
    const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
    try {
      await client.connect();
      await client.end();
      return "ready";
    } catch (err) {
      await client.end().catch(() => undefined);
      const code = errCode(err);
      if (code === "3D000") return createDatabase(databaseUrl, log);
      if (code && TRANSIENT.has(code) && Date.now() < deadline) {
        if (!announced) log("[startup] waiting for Postgres to accept connections…");
        announced = true;
        await sleep(2_000);
        continue;
      }
      throw err;
    }
  }
}

async function createDatabase(databaseUrl: string, log: (msg: string) => void): Promise<"created"> {
  const url = new URL(databaseUrl);
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!name) throw new Error("DATABASE_URL names no database");
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 5_000 });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
    log(`[startup] created database ${name}`);
  } catch (err) {
    // Another replica created it first.
    if (errCode(err) !== "42P04") {
      throw new Error(
        `database ${name} does not exist and could not be created (${err instanceof Error ? err.message : String(err)}). Create it once, or use a user allowed to CREATE DATABASE.`,
      );
    }
  } finally {
    await admin.end().catch(() => undefined);
  }
  return "created";
}
