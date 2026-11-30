import { fileURLToPath } from "node:url";
import type { SeedContent } from "@shared/seed-content";
import { readSeedFile } from "../content/seed-file";

/** Generic Acme content the API tests run against. The shipped seed/content.json holds only the starter roles. */
export const TEST_CONTENT_PATH = fileURLToPath(new URL("./content.json", import.meta.url));

export const readTestContent = (): Promise<SeedContent> => readSeedFile(TEST_CONTENT_PATH);
