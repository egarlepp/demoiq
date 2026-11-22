import { createDb, runMigrations } from "../db";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const { db, pool } = createDb(url);
runMigrations(db)
  .then(() => console.log("Migrations applied"))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
