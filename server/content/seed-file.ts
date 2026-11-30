import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedContentSchema, type SeedContent } from "@shared/seed-content";

export function defaultSeedPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // server/content/ in dev and dist/server/ in the image are both two levels below the repo root.
  return path.resolve(here, "../../seed/content.json");
}

export async function readSeedFile(file: string = defaultSeedPath()): Promise<SeedContent> {
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  return seedContentSchema.parse(raw);
}
