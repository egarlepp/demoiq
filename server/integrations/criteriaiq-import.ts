/**
 * Imports CriteriaIQ's solutions and their components as DemoIQ solutions, so both apps list the
 * same ones. A CriteriaIQ solution with components becomes one DemoIQ component per component (the
 * solution's name is the solution type, like Netwrix Auditor's File Servers and Entra ID); a
 * solution without components becomes a DemoIQ solution. Components carry their solution's
 * picture, since CriteriaIQ components have none.
 *
 * Each item records the CriteriaIQ item it came from (products.criteriaiq_ref), so importing again
 * updates the same DemoIQ solution instead of adding another.
 */
import type { CriteriaIqSolution } from "./criteriaiq";

export type ImportKind = "solution" | "component";

export interface ImportItem {
  /** "solution:<id>" or "component:<solution id>:<component id>". */
  ref: string;
  kind: ImportKind;
  solutionId: number;
  /** DemoIQ's solution type (family): the CriteriaIQ solution's name. */
  family: string;
  /** DemoIQ's component (module label), or null for a solution. */
  moduleLabel: string | null;
  description: string | null;
}

export interface ExistingProduct {
  slug: string;
  name: string;
  family: string;
  moduleLabel: string | null;
  criteriaiqRef: string | null;
}

const REF = /^(?:solution:\d{1,10}|component:\d{1,10}:\d{1,10})$/;
export const isImportRef = (ref: string) => REF.test(ref);

const norm = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Everything CriteriaIQ has that DemoIQ can import, in CriteriaIQ's order. */
export function importItems(solutions: readonly CriteriaIqSolution[]): ImportItem[] {
  const items: ImportItem[] = [];
  for (const s of solutions) {
    const family = s.name.trim();
    if (!s.components.length) {
      items.push({ ref: `solution:${s.id}`, kind: "solution", solutionId: s.id, family, moduleLabel: null, description: s.description });
      continue;
    }
    for (const c of s.components) {
      items.push({
        ref: `component:${s.id}:${c.id}`,
        kind: "component",
        solutionId: s.id,
        family,
        moduleLabel: c.name.trim(),
        description: c.description,
      });
    }
  }
  return items;
}

/**
 * The DemoIQ solution an item already is: the one linked to it, else the one with the same name
 * (solution type and component for a component; name or solution type for a solution, else the
 * only solution whose name contains it or is contained in it) that isn't linked to anything else.
 * Null when there's none, or more than one.
 */
export function existingFor(item: ImportItem, products: readonly ExistingProduct[]): string | null {
  const linked = products.find((p) => p.criteriaiqRef === item.ref);
  if (linked) return linked.slug;
  const free = products.filter((p) => !p.criteriaiqRef);
  const family = norm(item.family);
  if (item.kind === "component") {
    const hits = free.filter((p) => norm(p.moduleLabel) === norm(item.moduleLabel) && norm(p.family) === family);
    return hits.length === 1 ? hits[0]!.slug : null;
  }
  const solutions = free.filter((p) => !p.moduleLabel);
  const exact = solutions.filter((p) => norm(p.name) === family || norm(p.family) === family);
  if (exact.length) return exact.length === 1 ? exact[0]!.slug : null;
  // "Netwrix PingCastle" in CriteriaIQ is "Netwrix PingCastle Enterprise" in DemoIQ.
  const close = solutions.filter((p) => [norm(p.name), norm(p.family)].some((n) => n.includes(family) || family.includes(n)));
  return family.length >= 3 && close.length === 1 ? close[0]!.slug : null;
}

/** The name DemoIQ shows for an imported item. */
export function importName(item: Pick<ImportItem, "family" | "moduleLabel">): string {
  return item.moduleLabel ? `${item.family} — ${item.moduleLabel}` : item.family;
}

/** A free slug made from the item's names ("netwrix-auditor-entra-id", then "-2", "-3"...). */
export function importSlug(item: Pick<ImportItem, "family" | "moduleLabel">, taken: ReadonlySet<string>): string {
  const base =
    [item.family, item.moduleLabel ?? ""]
      .join(" ")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56)
      .replace(/-+$/, "") || "solution";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const slug = `${base}-${n}`;
    if (!taken.has(slug)) return slug;
  }
}
