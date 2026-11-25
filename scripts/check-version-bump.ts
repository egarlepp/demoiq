/**
 * Fails when this branch doesn't raise the version above the base branch's, or when the newest
 * changelog entry doesn't match it. Every PR bumps the version (see CLAUDE.md → Releases).
 *
 *   npm run check:version              compares with origin/main
 *   npm run check:version -- origin/x  compares with another ref
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { CHANGELOG, compareVersions } from "../shared/changelog";

const base = process.argv[2] ?? process.env.VERSION_BASE_REF ?? "origin/main";
if (!/^[\w./-]+$/.test(base)) {
  console.error(`check:version: "${base}" isn't a git ref.`);
  process.exit(2);
}

const current = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

let baseVersion: string;
try {
  const raw = execFileSync("git", ["show", `${base}:package.json`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  baseVersion = (JSON.parse(raw) as { version: string }).version;
} catch (err) {
  console.error(`check:version: can't read package.json on ${base}. Fetch it first (git fetch origin main).`);
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
}

const problems: string[] = [];
const diff = compareVersions(current, baseVersion);
if (diff === null) problems.push(`package.json version "${current}" (or ${base}'s "${baseVersion}") isn't x.y.z.`);
else if (diff <= 0) problems.push(`package.json is ${current}, not above ${base}'s ${baseVersion}. Bump it: minor for a feature, patch for fixes only.`);
if (CHANGELOG[0]?.version !== current) {
  problems.push(`shared/changelog.ts starts with ${CHANGELOG[0]?.version ?? "nothing"}; add an entry for ${current} at the top.`);
}

if (problems.length) {
  for (const p of problems) console.error(`check:version: ${p}`);
  process.exit(1);
}
console.log(`check:version: ${baseVersion} → ${current}, changelog entry present.`);
