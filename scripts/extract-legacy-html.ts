/**
 * One-off converter: reads the original single-file HTML tool and writes seed/content.json.
 *   npm run content:extract -- "<path to Demo Pilot.html>" [output path]
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { seedContentSchema } from "../shared/seed-content";
import { legacyHtmlToSeed } from "./legacy-html";

async function main(): Promise<void> {
  const [input, output = "seed/content.json"] = process.argv.slice(2);
  if (!input) {
    console.error('Usage: npm run content:extract -- "<path to legacy HTML>" [output.json]');
    process.exit(2);
  }
  const html = await readFile(input, "utf8");
  const seed = seedContentSchema.parse(legacyHtmlToSeed(html, path.basename(input)));
  await writeFile(output, JSON.stringify(seed, null, 2) + "\n", "utf8");
  const steps = seed.products.reduce((n, p) => n + p.steps.length, 0);
  console.log(
    `Wrote ${output}: ${seed.products.length} products, ${steps} steps, ${seed.kb.length} KB entries, ` +
      `${seed.personas.length} personas, ${seed.pains.length} pains`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
