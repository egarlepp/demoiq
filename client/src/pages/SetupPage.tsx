import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Search, SkipForward } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { EXPECTED_OUTCOMES, type CreateDemoBody, type ExpectedOutcome } from "@shared/demo";
import { ContentIcon } from "../components/ContentIcon";
import { Button, Card, Chip, ErrorNote, SectionLabel, Spinner, cx } from "../components/ui";
import { api, type CatalogProduct, type Demo, type Pain, type Persona } from "../lib/api";
import { useCatalog, useDemoTypes } from "../lib/queries";

const LAST_SETUP_KEY = "demoiq.lastSetup";

interface LastSetup {
  productSlug?: string;
  personaSlugs?: string[];
}

function readLastSetup(): LastSetup {
  try {
    return JSON.parse(localStorage.getItem(LAST_SETUP_KEY) ?? "{}") as LastSetup;
  } catch {
    return {};
  }
}

function rememberSetup(s: LastSetup): void {
  try {
    localStorage.setItem(LAST_SETUP_KEY, JSON.stringify(s));
  } catch {
    // Storage unavailable: nothing to remember.
  }
}

function matches(label: string, query: string): boolean {
  return label.toLowerCase().includes(query.trim().toLowerCase());
}

function FilterInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        className="w-full rounded-lg border border-border bg-bg py-1.5 pr-3 pl-8 text-sm"
      />
    </label>
  );
}

function PainPicker({ pains, productSlug, value, onChange }: { pains: Pain[]; productSlug: string; value: string | null; onChange: (v: string | null) => void }) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const relevant = pains.filter((p) => p.productSlugs.includes(productSlug));
  const general = pains.filter((p) => p.productSlugs.length === 0);
  const other = pains.filter((p) => p.productSlugs.length > 0 && !p.productSlugs.includes(productSlug));
  const searching = query.trim().length > 0;
  const visible = searching ? pains.filter((p) => matches(p.label, query)) : [...relevant, ...general, ...(showAll ? other : [])];
  // Keep the current choice visible even when it sits in the collapsed group.
  const selectedHidden = value && !visible.some((p) => p.slug === value) ? pains.find((p) => p.slug === value) : undefined;

  return (
    <div className="space-y-3">
      <FilterInput value={query} onChange={setQuery} label="Filter pains" />
      {!searching && relevant.length > 0 && <p className="text-xs text-muted">Most relevant to this solution first.</p>}
      <div className="flex flex-wrap gap-2">
        {[...(selectedHidden ? [selectedHidden] : []), ...visible].map((p) => (
          <Chip key={p.slug} selected={value === p.slug} onClick={() => onChange(value === p.slug ? null : p.slug)}>
            {p.label}
          </Chip>
        ))}
        {searching && visible.length === 0 && <p className="text-sm text-muted">No pain matches “{query}”.</p>}
      </div>
      {!searching && other.length > 0 && (
        <button type="button" className="text-sm text-primary hover:underline" onClick={() => setShowAll((s) => !s)}>
          {showAll ? "Show fewer" : `Show ${other.length} more`}
        </button>
      )}
    </div>
  );
}

function PersonaPicker({ personas, value, onChange }: { personas: Persona[]; value: string[]; onChange: (v: string[]) => void }) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const map = new Map<string, Persona[]>();
    for (const p of personas) if (!query || matches(p.label, query)) map.set(p.group, [...(map.get(p.group) ?? []), p]);
    return [...map.entries()];
  }, [personas, query]);
  const toggle = (slug: string) => onChange(value.includes(slug) ? value.filter((s) => s !== slug) : [...value, slug]);

  return (
    <div className="space-y-3">
      <FilterInput value={query} onChange={setQuery} label="Filter roles" />
      {groups.length === 0 && <p className="text-sm text-muted">No role matches “{query}”.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map(([group, items]) => (
          <div key={group}>
            <p className="mb-1.5 text-xs font-medium text-muted">{group}</p>
            <div className="flex flex-wrap gap-2">
              {items.map((p) => (
                <Chip key={p.slug} selected={value.includes(p.slug)} onClick={() => toggle(p.slug)}>
                  {p.label}
                </Chip>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProductPicker({ products, value, onChange }: { products: CatalogProduct[]; value: string; onChange: (slug: string) => void }) {
  const families = useMemo(() => {
    const map = new Map<string, CatalogProduct[]>();
    for (const p of products) map.set(p.family, [...(map.get(p.family) ?? []), p]);
    return [...map.entries()];
  }, [products]);
  const selected = products.find((p) => p.slug === value);

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {families.map(([family, items]) => {
          const active = selected?.family === family;
          const first = items[0]!;
          return (
            <button
              key={family}
              type="button"
              aria-pressed={active}
              onClick={() => !active && onChange(first.slug)}
              className={cx(
                "rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                active ? "border-primary bg-primary/10" : "border-border bg-surface hover:border-primary/60",
              )}
            >
              <span className="flex items-center gap-3">
                <ContentIcon {...first} size="md" fallback="product" />
                <span className="min-w-0">
                  <span className="block font-medium">{family}</span>
                  <span className="block text-sm text-muted">{items.length > 1 ? `${items.length} components` : first.tagline}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {selected && products.filter((p) => p.family === selected.family).length > 1 && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Which {selected.family} component?</p>
          <div className="flex flex-wrap gap-2">
            {products
              .filter((p) => p.family === selected.family)
              .map((p) => (
                <Chip key={p.slug} selected={p.slug === value} onClick={() => onChange(p.slug)} title={p.tagline}>
                  <span className="inline-flex items-center gap-1.5">
                    {/* A white backing keeps the tinted icon visible on the selected (primary-coloured) chip. */}
                    <span className="rounded bg-surface">
                      <ContentIcon {...p} size="xs" fallback="product" />
                    </span>
                    {p.moduleLabel ?? p.name}
                  </span>
                </Chip>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The presenter's ImpactIQ Demo Subtypes, so the demo is logged with the same type. Hidden without ImpactIQ. */
function DemoTypePicker({
  query,
  value,
  onChange,
}: {
  query: ReturnType<typeof useDemoTypes>;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  if (!query.data?.source) return null;
  const { types, note } = query.data;
  return (
    <div className="mt-4 border-t border-border pt-4">
      <p className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 text-xs font-medium text-muted">
        <span>Type of demo</span>
        <span className="font-normal">From ImpactIQ · optional</span>
      </p>
      {types.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Type of demo">
          {types.map((t) => (
            <Chip key={t} selected={value === t} onClick={() => onChange(value === t ? null : t)}>
              {t}
            </Chip>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">{note ?? "No demo types to pick from."}</p>
      )}
    </div>
  );
}

export function SetupPage() {
  const catalog = useCatalog();
  const [, navigate] = useLocation();
  const last = useMemo(readLastSetup, []);
  const [productSlug, setProductSlug] = useState<string | null>(null);
  const [painSlug, setPainSlug] = useState<string | null>(null);
  const [personaSlugs, setPersonaSlugs] = useState<string[] | null>(null);
  const [prospectName, setProspectName] = useState("");
  const [outcomes, setOutcomes] = useState<ExpectedOutcome[]>([]);
  const [outcomeOther, setOutcomeOther] = useState("");
  const [demoType, setDemoType] = useState<string | null>(null);
  const demoTypes = useDemoTypes();

  const create = useMutation({
    mutationFn: async ({ body, skipDiscovery }: { body: CreateDemoBody; skipDiscovery: boolean }) => {
      const demo = await api<Demo>("/demos", { method: "POST", body });
      if (skipDiscovery) await api<Demo>(`/demos/${demo.id}`, { method: "PATCH", body: { started: true } });
      return { demo, skipDiscovery };
    },
    onSuccess: ({ demo, skipDiscovery }) => navigate(skipDiscovery ? `/demo/${demo.id}/run` : `/demo/${demo.id}/discovery`),
  });

  if (catalog.isPending) return <Spinner label="Loading solutions…" />;
  if (catalog.isError) return <ErrorNote error={catalog.error} />;

  const { products, pains, personas } = catalog.data;
  if (products.length === 0) {
    return <p className="mx-auto max-w-3xl p-6 text-muted">No solutions are published yet. An admin needs to add content first.</p>;
  }
  const known = (slug: string | undefined) => (slug && products.some((p) => p.slug === slug) ? slug : undefined);
  const product = known(productSlug ?? undefined) ?? known(last.productSlug) ?? products[0]!.slug;
  const roles = personaSlugs ?? (last.personaSlugs ?? []).filter((s) => personas.some((p) => p.slug === s));

  const submit = (skipDiscovery: boolean) => (e?: FormEvent) => {
    e?.preventDefault();
    rememberSetup({ productSlug: product, personaSlugs: roles });
    create.mutate({
      body: {
        productSlug: product,
        painSlug,
        personaSlugs: roles,
        prospectName: prospectName.trim(),
        expectedOutcomes: outcomes,
        expectedOutcomeOther: outcomes.includes("Other") ? outcomeOther.trim() : "",
        demoType,
      },
      skipDiscovery,
    });
  };

  return (
    <main className="px-4 py-8 sm:px-6 lg:px-8">
      <form onSubmit={submit(false)} className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Set up your demo</h1>
          <p className="text-muted">Takes about 30 seconds. Only the solution is required.</p>
        </div>

        <Card className="p-4 sm:p-5">
          <SectionLabel>1 · Solution</SectionLabel>
          <ProductPicker products={products} value={product} onChange={setProductSlug} />
          <DemoTypePicker query={demoTypes} value={demoType} onChange={setDemoType} />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint="Optional">2 · Prospect</SectionLabel>
          <input
            value={prospectName}
            onChange={(e) => setProspectName(e.target.value)}
            maxLength={200}
            placeholder="Company name, used to personalise the talk track"
            className="w-full rounded-lg border border-border bg-bg px-3 py-2"
            aria-label="Prospect or company name"
          />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint="Pick the closest one">3 · Main pain</SectionLabel>
          <PainPicker pains={pains} productSlug={product} value={painSlug} onChange={setPainSlug} />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint={roles.length ? `${roles.length} selected` : "Select all that apply"}>4 · Who is on the call</SectionLabel>
          <PersonaPicker personas={personas} value={roles} onChange={setPersonaSlugs} />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint={outcomes.length ? `${outcomes.length} selected` : "Optional. Select all that apply"}>
            5 · What do you expect this demo to lead to?
          </SectionLabel>
          <div className="flex flex-wrap gap-2">
            {EXPECTED_OUTCOMES.map((o) => (
              <Chip
                key={o}
                selected={outcomes.includes(o)}
                onClick={() => setOutcomes((list) => (list.includes(o) ? list.filter((x) => x !== o) : [...list, o]))}
              >
                {o}
              </Chip>
            ))}
          </div>
          {outcomes.includes("Other") && (
            <input
              value={outcomeOther}
              onChange={(e) => setOutcomeOther(e.target.value)}
              maxLength={200}
              placeholder="Describe the outcome you expect"
              aria-label="Expected outcome"
              className="mt-3 w-full rounded-lg border border-border bg-bg px-3 py-2"
            />
          )}
        </Card>

        {create.isError && <ErrorNote error={create.error} />}

        <div className="sticky bottom-0 -mx-4 flex flex-col-reverse gap-2 border-t border-border bg-bg/95 px-4 py-3 backdrop-blur sm:mx-0 sm:flex-row sm:justify-end sm:rounded-xl sm:border">
          <Button type="button" variant="ghost" onClick={submit(true)} disabled={create.isPending}>
            <SkipForward className="size-4" aria-hidden /> Skip discovery
          </Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            {create.isPending ? "Starting…" : "Next: discovery questions"} <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </form>
    </main>
  );
}
