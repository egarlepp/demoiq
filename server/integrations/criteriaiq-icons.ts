/**
 * Copies CriteriaIQ's solution icons onto DemoIQ's solutions and components, so both apps show the
 * same picture. CriteriaIQ draws a solution with its uploaded graphic when it has one, else a lucide
 * icon; DemoIQ does the same with `image` (a data URI) and `icon`.
 *
 * The admin sees each DemoIQ solution next to the CriteriaIQ solution whose name matches best, can
 * change any pairing, and then copies. Graphics are downloaded with the CriteriaIQ key (scope
 * evaluation-requests:write, CriteriaIQ 0.12.12+) and stored in DemoIQ like an uploaded image.
 */
import { iconNames } from "lucide-react/dynamic";
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from "@shared/icons";
import { CriteriaIqError, type CriteriaIqConfig, type CriteriaIqSolution } from "./criteriaiq";

const TIMEOUT_MS = 20_000;
const GRAPHIC_PATH = "/api/files/system/solution-icons/";

const pascal = (kebab: string) =>
  kebab
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

const KEBAB = new Set<string>(iconNames);
/** Lucide's component name (what CriteriaIQ saves) → its kebab-case name (what DemoIQ saves). */
const BY_PASCAL = new Map<string, string>();
for (const name of iconNames) if (!BY_PASCAL.has(pascal(name))) BY_PASCAL.set(pascal(name), name);

/** CriteriaIQ saves lucide names in PascalCase ("ShieldCheck", "Building2"); DemoIQ uses kebab-case. Null for an unknown icon. */
export function lucideKebab(name: string | null): string | null {
  const n = name?.trim();
  if (!n) return null;
  if (KEBAB.has(n)) return n;
  return BY_PASCAL.get(n) ?? BY_PASCAL.get(n.replace(/Icon$/, "")) ?? null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export interface ProductNames {
  name: string;
  family: string;
  moduleLabel: string | null;
}

/**
 * The CriteriaIQ solution that best matches a DemoIQ solution or component: an exact name match
 * first, else the longest CriteriaIQ name contained in the DemoIQ name (or the other way round).
 * Null when nothing matches or two solutions tie.
 */
export function matchSolution(product: ProductNames, solutions: readonly CriteriaIqSolution[]): number | null {
  const names = [
    product.name,
    product.moduleLabel ? `${product.family} ${product.moduleLabel}` : "",
    product.moduleLabel ?? "",
  ]
    .map(norm)
    .filter((n) => n.length >= 3);
  let best: { id: number; score: number } | null = null;
  let tie = false;
  for (const s of solutions) {
    const sn = norm(s.name);
    if (sn.length < 3) continue;
    const score = names.some((n) => n === sn)
      ? 10_000
      : names.some((n) => n.includes(sn) || sn.includes(n))
        ? sn.length
        : 0;
    if (!score) continue;
    if (!best || score > best.score) {
      best = { id: s.id, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  return best && !tie ? best.id : null;
}

/**
 * Downloads a solution graphic as a data URI. Only CriteriaIQ's own solution-icon files are fetched,
 * from the saved CriteriaIQ address, so a graphicUrl can't point DemoIQ anywhere else.
 */
export async function fetchSolutionGraphic(cfg: CriteriaIqConfig, graphicUrl: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(graphicUrl, `${cfg.baseUrl}/`);
  } catch {
    throw new CriteriaIqError("CriteriaIQ sent a graphic address DemoIQ can't read.");
  }
  if (url.origin !== new URL(cfg.baseUrl).origin || !url.pathname.startsWith(GRAPHIC_PATH)) {
    throw new CriteriaIqError("The graphic isn't one of CriteriaIQ's solution icons, so DemoIQ didn't fetch it.");
  }
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new CriteriaIqError("Couldn't download the graphic from CriteriaIQ.");
  }
  if (res.status === 401 || res.status === 403) {
    throw new CriteriaIqError("CriteriaIQ didn't let the key read solution graphics. CriteriaIQ needs version 0.12.12 or later.", true);
  }
  if (!res.ok) throw new CriteriaIqError(`CriteriaIQ returned ${res.status} for the graphic.`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES) throw new CriteriaIqError(`The graphic is larger than ${MAX_IMAGE_BYTES / 1024} KB.`);
  const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!(IMAGE_TYPES as readonly string[]).includes(type)) {
    throw new CriteriaIqError("The graphic isn't a PNG, JPEG, WebP or SVG image.");
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new CriteriaIqError(`The graphic is larger than ${MAX_IMAGE_BYTES / 1024} KB.`);
  if (!bytes.length) throw new CriteriaIqError("The graphic is empty.");
  return `data:${type};base64,${bytes.toString("base64")}`;
}
