/**
 * Additive content import. Existing rows are never overwritten.
 *   npm run content:import -- [path/to/content.json]
 */
import { importSeed } from "../content/import";
import { readSeedFile } from "../content/seed-file";
import { createDb, runMigrations } from "../db";

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const file = process.argv[2];
  const { db, pool } = createDb(url);
  try {
    await runMigrations(db);
    const seed = await readSeedFile(file);
    const result = await importSeed(db, seed, null);
    console.log(`Imported from ${seed.source}: ${JSON.stringify(result)}`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
