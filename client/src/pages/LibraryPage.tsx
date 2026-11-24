import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { ContentIcon } from "../components/ContentIcon";
import { Button, cx } from "../components/ui";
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
      <ol className="space-y-1.5">
        {steps.map((s, i) => (
          <li key={s.id} className="flex items-center gap-2">
            <span className="w-5 shrink-0 text-right text-muted tabular-nums">{i + 1}.</span>
            <ContentIcon icon={s.icon} iconColor={s.iconColor} size="xs" />
            <span>
              {s.title}{" "}
              <span className="text-muted">
                ({s.durationMinutes} min{s.optional ? ", optional" : ""})
              </span>
            </span>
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

/** One family (Netwrix Auditor, …): a header bar that opens and closes, collapsed by default. */
function FamilySection({ family, items, initiallyExpanded }: { family: string; items: CatalogProduct[]; initiallyExpanded: boolean }) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const first = items[0]!;
  const toggle = (slug: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  const panelId = `family-${first.slug}`;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}
        className={cx("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-subtle", expanded && "border-b border-border")}
      >
        {expanded ? <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />}
        <ContentIcon {...first} size="md" fallback="product" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{family}</span>
          <span className="block truncate text-sm text-muted">{items.length > 1 ? `${items.length} components` : first.tagline}</span>
        </span>
      </button>
      {expanded && (
        <ul id={panelId}>
          {items.map((p) => (
            <li key={p.slug} className="border-b border-border last:border-b-0">
              <button
                type="button"
                className="flex w-full items-center gap-3 py-3 pr-4 pl-11 text-left hover:bg-subtle"
                aria-expanded={open.has(p.slug)}
                onClick={() => toggle(p.slug)}
              >
                {items.length > 1 && <ContentIcon {...p} size="sm" />}
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{p.moduleLabel ?? p.name}</span>
                  <span className="block text-sm text-muted">{p.tagline}</span>
                </span>
                {open.has(p.slug) ? <ChevronDown className="size-4 text-muted" aria-hidden /> : <ChevronRight className="size-4 text-muted" aria-hidden />}
              </button>
              {open.has(p.slug) && (
                <div className="pr-4 pb-4 pl-11">
                  <ProductSummary slug={p.slug} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LibraryPage() {
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/content/catalog") });
  // Bumped to remount every section open or closed at once.
  const [all, setAll] = useState<{ key: number; expanded: boolean }>({ key: 0, expanded: false });

  const families = useMemo(() => {
    const map = new Map<string, CatalogProduct[]>();
    for (const p of catalog.data?.products ?? []) map.set(p.family, [...(map.get(p.family) ?? []), p]);
    return [...map.entries()];
  }, [catalog.data]);

  if (catalog.isPending) return <p className="text-muted">Loading content…</p>;
  if (catalog.isError) return <p className="text-danger">{catalog.error.message}</p>;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Content library</h1>
          <p className="text-muted">
            {catalog.data.products.length} solutions · {catalog.data.personas.length} personas · {catalog.data.pains.length} pains. Admins
            edit content in the admin console.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setAll({ key: all.key + 1, expanded: !all.expanded })}>
          {all.expanded ? "Collapse all" : "Expand all"}
        </Button>
      </div>
      <div className="space-y-3">
        {families.map(([family, items]) => (
          <FamilySection key={`${family}:${all.key}`} family={family} items={items} initiallyExpanded={all.expanded} />
        ))}
      </div>
    </section>
  );
}
