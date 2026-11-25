import vm from "node:vm";
import type { SeedContent } from "../shared/seed-content";
import { guessStepRole } from "../shared/demo-plan";
import { PAIN_PRODUCTS, personaGroup } from "./starter-taxonomy";

/** Shapes used by the original single-file "Demo Pilot" HTML tool. */
interface LegacyStep {
  title: string;
  duration: string;
  optional?: boolean;
  talk?: string[];
  doSteps?: { action?: string; nav?: string; tip?: string }[];
  points?: string[];
  why?: string;
  checkin?: string;
}
interface LegacyScript {
  name: string;
  tagline?: string;
  closingQ?: string;
  resonated?: string[];
  steps: LegacyStep[];
  objections?: { q: string; a: string }[];
}
interface LegacyDiscovery {
  q: string;
  hint?: string;
  opts: string[];
  impacts?: Record<string, { type: string; text: string }>;
}
interface LegacyCompetitor {
  id: string;
  label: string;
  points: { h: string; s: string }[];
}
interface LegacyKb {
  products?: string[];
  keywords?: string[];
  q: string;
  a: string;
}
export interface LegacyData {
  SCRIPTS: Record<string, LegacyScript>;
  QA_KB: LegacyKb[];
  DISCOVERY: Record<string, LegacyDiscovery[]>;
  COMPETITORS: Record<string, LegacyCompetitor[]>;
}

const DATA_CONSTS = ["SCRIPTS", "QA_KB", "DISCOVERY", "COMPETITORS"] as const;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m)
    .trim();
}

/**
 * Runs the HTML's inline script in an isolated VM context with an inert DOM stub,
 * then reads back the four data constants. The script's own functions never execute
 * because nothing in the stub fires events.
 */
export function readLegacyData(html: string): LegacyData {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map((m) => m[1] ?? "");
  const source = scripts.find((s) => DATA_CONSTS.every((name) => new RegExp(`const\\s+${name}\\s*=`).test(s)));
  if (!source) throw new Error(`No inline <script> defines all of ${DATA_CONSTS.join(", ")}`);

  const exposed = source.replace(new RegExp(`const\\s+(${DATA_CONSTS.join("|")})\\s*=`, "g"), "globalThis.$1 =");
  const inertElement = new Proxy({}, { get: () => () => null });
  const sandbox: Record<string, unknown> = {
    document: {
      addEventListener: () => undefined,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => inertElement,
      body: inertElement,
    },
    window: { addEventListener: () => undefined },
    navigator: {},
    setInterval: () => 0,
    clearInterval: () => undefined,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    console: { log: () => undefined, warn: () => undefined, error: () => undefined },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(exposed, sandbox, { timeout: 5_000 });

  for (const name of DATA_CONSTS) {
    if (sandbox[name] === undefined) throw new Error(`${name} was not defined after evaluating the script`);
  }
  // Round-trip through JSON to drop any prototype ties to the VM context.
  return JSON.parse(
    JSON.stringify({
      SCRIPTS: sandbox.SCRIPTS,
      QA_KB: sandbox.QA_KB,
      DISCOVERY: sandbox.DISCOVERY,
      COMPETITORS: sandbox.COMPETITORS,
    }),
  ) as LegacyData;
}

/**
 * Reads the run of `<div class="pill" data-v="slug">Label</div>` children that directly
 * follow the opening tag of the element with the given id. Stops at the first non-pill tag.
 */
export function readPills(html: string, containerId: string): { slug: string; label: string }[] {
  const idAt = html.indexOf(`id="${containerId}"`);
  if (idAt === -1) throw new Error(`Element #${containerId} not found`);
  const pillRe = /\s*<div class="(?:sub-)?pill[^"]*" data-v="([^"]+)">([^<]+)<\/div>/y;
  pillRe.lastIndex = html.indexOf(">", idAt) + 1;
  const pills: { slug: string; label: string }[] = [];
  for (let m = pillRe.exec(html); m; m = pillRe.exec(html)) {
    pills.push({ slug: m[1]!, label: decodeEntities(m[2]!) });
  }
  if (pills.length === 0) throw new Error(`No pills found in #${containerId}`);
  return pills;
}

/** Reads the product <select id="prod-sel"> options. */
export function readProductOptions(html: string): { value: string; label: string }[] {
  const block = html.match(/<select[^>]*id="prod-sel"[^>]*>([\s\S]*?)<\/select>/);
  if (!block?.[1]) throw new Error("Product select #prod-sel not found");
  return [...block[1].matchAll(/<option value="([^"]+)"[^>]*>([^<]+)<\/option>/g)].map((m) => ({
    value: m[1]!,
    label: decodeEntities(m[2]!),
  }));
}

export function parseDurationMinutes(duration: string): number {
  const m = duration.match(/(\d+)\s*min/i);
  if (!m) throw new Error(`Unrecognised step duration "${duration}"`);
  return Number(m[1]);
}

function toImpactType(type: string | undefined): "ok" | "warn" | "info" {
  return type === "ok" || type === "warn" || type === "info" ? type : "info";
}

/**
 * The HTML tool tagged KB entries with "all" for every product, and answered Entra ID
 * questions from the "auditor" entries. DemoIQ uses an empty list for "every product"
 * and lists each product explicitly.
 */
export function legacyKbProducts(tags: string[]): string[] {
  if (tags.length === 0 || tags.includes("all")) return [];
  const out = new Set(tags);
  if (out.has("auditor")) out.add("entraid");
  return [...out];
}

/** Converts the HTML tool's data into DemoIQ's seed format. */
export function legacyHtmlToSeed(html: string, sourceName: string): SeedContent {
  const data = readLegacyData(html);
  const options = readProductOptions(html);
  const modulePills = readPills(html, "auditor-module-pills");

  // A select option either names a product slug directly or a "<family>-group" whose
  // modules are listed as sub-pills.
  const familyOf = new Map<string, { family: string; moduleLabel: string | null; order: number }>();
  options.forEach((opt, i) => {
    if (opt.value.endsWith("-group")) {
      modulePills.forEach((pill, j) =>
        familyOf.set(pill.slug, { family: opt.label, moduleLabel: pill.label, order: i * 10 + j }),
      );
    } else {
      familyOf.set(opt.value, { family: opt.label, moduleLabel: null, order: i * 10 });
    }
  });

  const products = Object.entries(data.SCRIPTS)
    .map(([slug, script]) => {
      const fam = familyOf.get(slug) ?? { family: script.name, moduleLabel: null, order: 999 };
      return {
        order: fam.order,
        product: {
          slug,
          name: script.name,
          tagline: script.tagline ?? "",
          family: fam.family,
          moduleLabel: fam.moduleLabel,
          closingQuestion: script.closingQ ?? "",
          resonatedOptions: script.resonated ?? [],
          steps: script.steps.map((s, i, all) => ({
            title: s.title,
            durationMinutes: parseDurationMinutes(s.duration),
            optional: Boolean(s.optional),
            role: guessStepRole(i, all.length, s.title),
            talkTrack: s.talk ?? [],
            doSteps: (s.doSteps ?? []).map((d) => ({ action: d.action ?? "", nav: d.nav ?? "", tip: d.tip ?? "" })),
            keyPoints: s.points ?? [],
            why: s.why ?? "",
            checkIn: s.checkin ?? "",
          })),
          discovery: (data.DISCOVERY[slug] ?? []).map((d) => ({
            question: d.q,
            hint: d.hint ?? "",
            options: d.opts.map((label) => ({
              label,
              impactType: toImpactType(d.impacts?.[label]?.type),
              impactText: d.impacts?.[label]?.text ?? "",
            })),
          })),
          objections: (script.objections ?? []).map((o) => ({ question: o.q, answer: o.a })),
          competitors: (data.COMPETITORS[slug] ?? []).map((c) => ({
            key: c.id,
            label: c.label,
            points: c.points.map((p) => ({ headline: p.h, detail: p.s })),
          })),
        },
      };
    })
    .sort((a, b) => a.order - b.order)
    .map((p) => p.product);

  return {
    version: 1,
    source: sourceName,
    personas: readPills(html, "persona-pills").map((p) => ({ ...p, group: personaGroup(p.slug) })),
    pains: readPills(html, "pain-pills").map((p) => ({
      ...p,
      // Only keep products this file actually defines.
      productSlugs: (PAIN_PRODUCTS[p.slug] ?? []).filter((s) => s in data.SCRIPTS),
    })),
    products,
    kb: data.QA_KB.map((k) => ({
      productSlugs: legacyKbProducts(k.products ?? []),
      keywords: k.keywords ?? [],
      question: k.q,
      answer: k.a,
    })),
  };
}
