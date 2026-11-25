import type { Catalog, CatalogProduct } from "../lib/api";

export function productTitle(p: Pick<CatalogProduct, "family" | "moduleLabel" | "name">): string {
  return p.moduleLabel ? `${p.family} · ${p.moduleLabel}` : p.name;
}

/** "Netwrix Auditor · Entra ID + Netwrix 1Secure" for a demo that covers several solutions. */
export function planTitle(pkg: { product: Parameters<typeof productTitle>[0]; products?: Parameters<typeof productTitle>[0][] }): string {
  return (pkg.products?.length ? pkg.products : [pkg.product]).map(productTitle).join(" + ");
}

export function personaLabels(catalog: Catalog | undefined, slugs: string[]): string[] {
  return slugs.map((s) => catalog?.personas.find((p) => p.slug === s)?.label ?? s);
}

export function painLabel(catalog: Catalog | undefined, slug: string | null): string | null {
  if (!slug) return null;
  return catalog?.pains.find((p) => p.slug === slug)?.label ?? slug;
}

/** Where to resume a demo that is still running. */
export function resumePath(demo: { id: string; startedAt: string | null }): string {
  return demo.startedAt ? `/demo/${demo.id}/run` : `/demo/${demo.id}/discovery`;
}
