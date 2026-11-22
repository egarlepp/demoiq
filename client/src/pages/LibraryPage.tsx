import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api, type Catalog, type CatalogProduct, type ProductPackage } from "../lib/api";

function ProductSummary({ slug }: { slug: string }) {
  const pkg = useQuery({ queryKey: ["product", slug], queryFn: () => api<ProductPackage>(`/content/products/${slug}`) });
  if (pkg.isPending) return <p className="text-sm text-muted">Loading…</p>;
  if (pkg.isError) return <p className="text-sm text-danger">{pkg.error.message}</p>;
  const { steps, discovery, objections, competitors, product } = pkg.data;
  const minutes = steps.reduce((n, s) => n + s.durationMinutes, 0);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">
        {steps.length} steps · {minutes} min · {discovery.length} discovery questions · {objections.length} objections ·{" "}
        {competitors.length} competitor cards
      </p>
      <ol className="list-decimal space-y-1 pl-5">
        {steps.map((s) => (
          <li key={s.id}>
            {s.title} <span className="text-muted">({s.durationMinutes} min{s.optional ? ", optional" : ""})</span>
          </li>
        ))}
      </ol>
      {product.closingQuestion && (
        <p>
          <span className="font-medium">Closing question:</span> {product.closingQuestion}
        </p>
      )}
    </div>
  );
}

export function LibraryPage() {
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/content/catalog") });
  const [open, setOpen] = useState<string | null>(null);

  const families = useMemo(() => {
    const map = new Map<string, CatalogProduct[]>();
    for (const p of catalog.data?.products ?? []) map.set(p.family, [...(map.get(p.family) ?? []), p]);
    return [...map.entries()];
  }, [catalog.data]);

  if (catalog.isPending) return <p className="text-muted">Loading content…</p>;
  if (catalog.isError) return <p className="text-danger">{catalog.error.message}</p>;

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Content library</h1>
        <p className="text-muted">
          {catalog.data.products.length} products · {catalog.data.personas.length} personas · {catalog.data.pains.length} pains. The guided
          demo screen and admin editing arrive in the next steps.
        </p>
      </div>
      {families.map(([family, items]) => (
        <div key={family} className="rounded-xl border border-border bg-surface">
          <h2 className="border-b border-border px-4 py-3 font-semibold">{family}</h2>
          <ul>
            {items.map((p) => (
              <li key={p.slug} className="border-b border-border last:border-b-0">
                <button
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-bg"
                  aria-expanded={open === p.slug}
                  onClick={() => setOpen(open === p.slug ? null : p.slug)}
                >
                  <span>
                    <span className="font-medium">{p.moduleLabel ?? p.name}</span>
                    <span className="block text-sm text-muted">{p.tagline}</span>
                  </span>
                  <span className="text-muted">{open === p.slug ? "−" : "+"}</span>
                </button>
                {open === p.slug && (
                  <div className="px-4 pb-4">
                    <ProductSummary slug={p.slug} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
