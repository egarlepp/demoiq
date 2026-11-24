import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";
import { bootstrapAdmin } from "./bootstrap";
import { contentIsEmpty, importSeed } from "./content/import";
import { readSeedFile } from "./content/seed-file";
import { createDb, ensureDatabase, runMigrations } from "./db";
import { DocSync } from "./docs/sync";
import { failInterruptedImpactIqLogs } from "./integrations/impactiq";
import { loadEnv } from "./env";

async function main(): Promise<void> {
  const env = loadEnv();
  // A fresh install needs no manual database steps: wait for Postgres, create the
  // database if it's missing, then apply every migration.
  await ensureDatabase(env.DATABASE_URL);
  const { db, pool } = createDb(env.DATABASE_URL);

  await runMigrations(db);
  console.log("[startup] database schema is up to date");

  const admin = await bootstrapAdmin(db, env);
  if (admin === "created") console.log(`[startup] created bootstrap admin ${env.BOOTSTRAP_ADMIN_EMAIL}`);
  if (admin === "missing") {
    console.warn("[startup] no users exist and BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD are not set; nobody can sign in yet");
  }

  if (env.SEED_ON_FIRST_START && (await contentIsEmpty(db))) {
    const result = await importSeed(db, await readSeedFile(), null);
    console.log(`[startup] imported starter content: ${JSON.stringify(result)}`);
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const staticDir = env.NODE_ENV === "production" ? path.resolve(here, "../public") : undefined;
  const docSync = new DocSync(db, env);
  await docSync.markInterrupted();
  await failInterruptedImpactIqLogs(db);
  const stopScheduler = docSync.startScheduler();
  const app = createApp({ db, pool, env, staticDir, docSync });

  const server = app.listen(env.PORT, () => console.log(`[startup] DemoIQ listening on :${env.PORT}`));

  const shutdown = (signal: string) => {
    console.log(`[shutdown] ${signal} received`);
    stopScheduler();
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error("[startup] fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
