import type { Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { createApp } from "./app";
import { contentIsEmpty, importSeed } from "./content/import";
import { readSeedFile } from "./content/seed-file";
import { createDb, ensureDatabase, runMigrations } from "./db";
import { DocSync } from "./docs/sync";
import { loadEnv } from "./env";
import { hasUsers, SetupGate } from "./first-admin";
import { checkEncryptionKey } from "./key-check";
import { withGeneratedSecrets } from "./secrets";
import { describeStartupError, serveStartupError, type StartupProblem } from "./startup-error";

const RETRY_MS = 30_000;

interface Running {
  server: Server;
  stop: () => void;
  pool: pg.Pool;
}

/** Starts DemoIQ, or throws what stopped it. Closes anything it opened before throwing. */
async function boot(listen: (app: ReturnType<typeof createApp>, port: number) => Promise<Server>): Promise<Running> {
  const env = loadEnv(await withGeneratedSecrets(process.env));
  await ensureDatabase(env.DATABASE_URL, { waitMs: 20_000 });
  const { db, pool } = createDb(env.DATABASE_URL);
  try {
    await runMigrations(db);

    const keyCheck = await checkEncryptionKey(db, env.ENCRYPTION_KEY, { acceptNewKey: env.ACCEPT_NEW_ENCRYPTION_KEY });
    if (keyCheck === "reset") console.warn("[startup] new ENCRYPTION_KEY accepted; stored API keys and client secrets were cleared");

    const setup = new SetupGate(env.SETUP_TOKEN);
    if (!(await hasUsers(db))) setup.announce();

    if (env.SEED_ON_FIRST_START && (await contentIsEmpty(db))) {
      const result = await importSeed(db, await readSeedFile(), null);
      console.log(`[startup] imported starter content: ${JSON.stringify(result)}`);
    }

    const here = path.dirname(fileURLToPath(import.meta.url));
    const staticDir = env.NODE_ENV === "production" ? path.resolve(here, "../public") : undefined;
    const docSync = new DocSync(db, env);
    await docSync.markInterrupted();
    const app = createApp({ db, pool, env, staticDir, docSync, setup });
    const server = await listen(app, env.PORT);
    const stopScheduler = docSync.startScheduler();
    console.log(`[startup] DemoIQ listening on :${env.PORT}`);
    return { server, pool, stop: stopScheduler };
  } catch (err) {
    await pool.end().catch(() => undefined);
    throw err;
  }
}

/** The port to serve on even when the environment can't be parsed. */
function fallbackPort(): number {
  const port = Number(process.env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 5000;
}

async function main(): Promise<void> {
  let errorPage: { stop: () => Promise<void> } | null = null;
  let problem: StartupProblem | null = null;
  let running: Running | null = null;
  let shuttingDown = false;

  const listen = async (app: ReturnType<typeof createApp>, port: number): Promise<Server> => {
    // Hand the port over from the error page to the app.
    if (errorPage) {
      await errorPage.stop();
      errorPage = null;
    }
    return new Promise<Server>((resolve, reject) => {
      const server = app.listen(port, (err?: Error) => (err ? reject(err) : resolve(server)));
    });
  };

  const shutdown = (signal: string) => {
    console.log(`[shutdown] ${signal} received`);
    shuttingDown = true;
    setTimeout(() => process.exit(1), 10_000).unref();
    if (!running) {
      void (errorPage?.stop() ?? Promise.resolve()).finally(() => process.exit(0));
      return;
    }
    const { server, pool, stop } = running;
    stop();
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  while (!shuttingDown) {
    try {
      running = await boot(listen);
      return;
    } catch (err) {
      problem = describeStartupError(err);
      console.error(`[startup] ${problem.title}: ${err instanceof Error ? err.message : String(err)}`);
      if (!errorPage) {
        const current = () => problem!;
        errorPage = serveStartupError(fallbackPort(), current);
      }
      if (!problem.retry) {
        console.error("[startup] not retrying; fix the setting and restart. Serving the error page meanwhile.");
        return;
      }
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
}

main().catch((err: unknown) => {
  console.error("[startup] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
