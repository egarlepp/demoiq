import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Clock, Search, SkipForward } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { EXPECTED_OUTCOMES, type CreateDemoInput, type ExpectedOutcome } from "@shared/demo";
import { MAX_DEMO_PRODUCTS, MEETING_LENGTHS, type MeetingLength } from "@shared/demo-plan";
import { ContentIcon } from "../components/ContentIcon";
import { Button, Card, Chip, ErrorNote, SectionLabel, Spinner, cx } from "../components/ui";
import { api, type CatalogProduct, type Demo, type Pain, type Persona } from "../lib/api";
import { productTitle } from "../demo/labels";
import { useCatalog, useDemoTypes, usePlan } from "../lib/queries";

const LAST_SETUP_KEY = "demoiq.lastSetup";

interface LastSetup {
  productSlug?: string;
  productSlugs?: string[];
  personaSlugs?: string[];
  meetingMinutes?: number;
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

function PainPicker({ pains, productSlugs, value, onChange }: { pains: Pain[]; productSlugs: string[]; value: string | null; onChange: (v: string | null) => void }) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const fits = (p: Pain) => p.productSlugs.some((s) => productSlugs.includes(s));
  const relevant = pains.filter(fits);
  const general = pains.filter((p) => p.productSlugs.length === 0);
  const other = pains.filter((p) => p.productSlugs.length > 0 && !fits(p));
  const searching = query.trim().length > 0;
  const visible = searching ? pains.filter((p) => matches(p.label, query)) : [...relevant, ...general, ...(showAll ? other : [])];
  // Keep the current choice visible even when it sits in the collapsed group.
  const selectedHidden = value && !visible.some((p) => p.slug === value) ? pains.find((p) => p.slug === value) : undefined;

  return (
    <div className="space-y-3">
      <FilterInput value={query} onChange={setQuery} label="Filter pains" />
      {!searching && relevant.length > 0 && <p className="text-xs text-muted">{productSlugs.length > 1 ? "Most relevant to these solutions first." : "Most relevant to this solution first."}</p>}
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

/**
 * Picks one or more solutions. Clicking a solution type adds it (its first component) or removes it; a type with
 * several components then shows them as chips, and any number can be ticked. The order picked is the demo's order.
 */
function ProductPicker({ products, value, onChange }: { products: CatalogProduct[]; value: string[]; onChange: (slugs: string[]) => void }) {
  const families = useMemo(() => {
    const map = new Map<string, CatalogProduct[]>();
    for (const p of products) map.set(p.family, [...(map.get(p.family) ?? []), p]);
    return [...map.entries()];
  }, [products]);
  const chosen = value.map((s) => products.find((p) => p.slug === s)).filter((p): p is CatalogProduct => Boolean(p));
  const chosenFamilies = [...new Set(chosen.map((p) => p.family))];
  const full = value.length >= MAX_DEMO_PRODUCTS;

  const toggleFamily = (family: string, first: CatalogProduct) => {
    const inFamily = chosen.filter((p) => p.family === family).map((p) => p.slug);
    if (inFamily.length) {
      // Keep at least one solution chosen.
      if (inFamily.length < value.length) onChange(value.filter((s) => !inFamily.includes(s)));
    } else if (!full) onChange([...value, first.slug]);
  };
  const toggleComponent = (slug: string, family: string) => {
    if (!value.includes(slug)) {
      if (!full) onChange([...value, slug]);
      return;
    }
    const others = chosen.filter((p) => p.family === family && p.slug !== slug);
    // Untick the last component of the last type and nothing would be left: keep it.
    if (others.length || value.length > 1) onChange(value.filter((s) => s !== slug));
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Pick one or more. The demo follows the order you pick them in.</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {families.map(([family, items]) => {
          const picked = chosen.filter((p) => p.family === family);
          const active = picked.length > 0;
          const first = items[0]!;
          const order = active ? value.indexOf(picked[0]!.slug) : -1;
          return (
            <button
              key={family}
              type="button"
              aria-pressed={active}
              disabled={!active && full}
              onClick={() => toggleFamily(family, first)}
              className={cx(
                "relative rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50",
                active ? "border-primary bg-primary/10" : "border-border bg-surface hover:border-primary/60",
              )}
            >
              <span className="flex items-center gap-3">
                <ContentIcon {...first} size="md" fallback="product" />
                <span className="min-w-0">
                  <span className="block font-medium">{family}</span>
                  <span className="block text-sm text-muted">
                    {items.length > 1 ? (active ? `${picked.length} of ${items.length} components` : `${items.length} components`) : first.tagline}
                  </span>
                </span>
              </span>
              {active && value.length > 1 && (
                <span className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-text" aria-label={`Part ${order + 1} of the demo`}>
                  {order + 1}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {chosenFamilies
        .map((family) => [family, products.filter((p) => p.family === family)] as const)
        .filter(([, items]) => items.length > 1)
        .map(([family, items]) => (
          <div key={family}>
            <p className="mb-1.5 text-xs font-medium text-muted">Which {family} components?</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label={`${family} components`}>
              {items.map((p) => (
                <Chip key={p.slug} selected={value.includes(p.slug)} onClick={() => toggleComponent(p.slug, family)} title={p.tagline}>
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
        ))}
      {full && <p className="text-xs text-muted">A demo can cover up to {MAX_DEMO_PRODUCTS} solutions.</p>}
    </div>
  );
}

/** How long the meeting is; the plan is fitted to it. */
function MeetingLengthPicker({ value, onChange }: { value: MeetingLength; onChange: (m: MeetingLength) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Meeting length">
      {MEETING_LENGTHS.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          onClick={() => onChange(m)}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
            value === m ? "border-primary bg-primary text-primary-text" : "border-border bg-surface hover:border-primary/60",
          )}
        >
          <Clock className="size-4" aria-hidden />
          {m} min
        </button>
      ))}
    </div>
  );
}

/** What the demo will cover: the merged steps that fit, and what was left out. */
function PlanPreview({ productSlugs, minutes }: { productSlugs: string[]; minutes: MeetingLength }) {
  const plan = usePlan(productSlugs, minutes, { preview: true });
  if (plan.isError) return <ErrorNote error={plan.error} />;
  if (!plan.data) return <Spinner label="Building the plan…" />;
  const { steps, cut, plan: p, products } = plan.data;
  const productOf = (slug: string) => products.find((x) => x.slug === slug);
  const multi = products.length > 1;
  const timeCut = cut.filter((c) => c.reason === "time");
  const dupCut = cut.filter((c) => c.reason === "duplicate");

  return (
    <div className="space-y-3" aria-live="polite">
      <p className="text-sm">
        <strong>
          {steps.length} steps, {p.plannedMinutes} of {p.budgetMinutes} min
        </strong>
        <span className="text-muted"> · {p.reserveMinutes} min kept for discovery and questions</span>
      </p>
      <ol className="divide-y divide-border rounded-lg border border-border">
        {steps.map((s, i) => {
          const owner = productOf(s.productSlug);
          return (
            <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="w-5 shrink-0 text-right text-xs text-muted">{i + 1}.</span>
              <ContentIcon icon={s.icon} iconColor={s.iconColor} size="xs" />
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              {multi && owner && (
                <span className="hidden max-w-48 shrink-0 truncate text-xs text-muted sm:inline" title={productTitle(owner)}>
                  {owner.moduleLabel ?? owner.name}
                </span>
              )}
              <span className="w-12 shrink-0 text-right text-xs text-muted tabular-nums">{s.durationMinutes} min</span>
            </li>
          );
        })}
      </ol>
      {timeCut.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">
            {timeCut.length} {timeCut.length === 1 ? "step" : "steps"} left out to fit {minutes} minutes (
            {timeCut.reduce((n, c) => n + c.step.durationMinutes, 0)} min)
          </summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-muted">
            {timeCut.map(({ step }) => (
              <li key={step.id}>
                {step.title} · {step.durationMinutes} min{step.optional ? " · optional" : ""}
                {multi && productOf(step.productSlug) ? ` · ${productOf(step.productSlug)!.moduleLabel ?? productOf(step.productSlug)!.name}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
      {dupCut.length > 0 && (
        <p className="text-xs text-muted">
          One opening and one closing step are used for the whole demo, so {dupCut.map((c) => `“${c.step.title}”`).join(", ")}{" "}
          {dupCut.length === 1 ? "is" : "are"} left out.
        </p>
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
  const [productSlugs, setProductSlugs] = useState<string[] | null>(null);
  const [meetingMinutes, setMeetingMinutes] = useState<MeetingLength | null>(null);
  const [painSlug, setPainSlug] = useState<string | null>(null);
  const [personaSlugs, setPersonaSlugs] = useState<string[] | null>(null);
  const [prospectName, setProspectName] = useState("");
  const [outcomes, setOutcomes] = useState<ExpectedOutcome[]>([]);
  const [outcomeOther, setOutcomeOther] = useState("");
  const [demoType, setDemoType] = useState<string | null>(null);
  const demoTypes = useDemoTypes();

  const create = useMutation({
    mutationFn: async ({ body, skipDiscovery }: { body: CreateDemoInput; skipDiscovery: boolean }) => {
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
  const remembered = (last.productSlugs ?? (last.productSlug ? [last.productSlug] : [])).filter((s) => known(s));
  const chosen = productSlugs ?? (remembered.length ? remembered.slice(0, MAX_DEMO_PRODUCTS) : [products[0]!.slug]);
  const minutes = meetingMinutes ?? MEETING_LENGTHS.find((m) => m === last.meetingMinutes) ?? 60;
  const roles = personaSlugs ?? (last.personaSlugs ?? []).filter((s) => personas.some((p) => p.slug === s));

  const submit = (skipDiscovery: boolean) => (e?: FormEvent) => {
    e?.preventDefault();
    rememberSetup({ productSlugs: chosen, personaSlugs: roles, meetingMinutes: minutes });
    create.mutate({
      body: {
        productSlugs: chosen,
        meetingMinutes: minutes,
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
          <p className="text-muted">Takes about 30 seconds. Only the solution and meeting length are needed.</p>
        </div>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint={chosen.length > 1 ? `${chosen.length} selected` : undefined}>1 · Solution</SectionLabel>
          <ProductPicker products={products} value={chosen} onChange={setProductSlugs} />
          <DemoTypePicker query={demoTypes} value={demoType} onChange={setDemoType} />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel>2 · How long is the meeting?</SectionLabel>
          <MeetingLengthPicker value={minutes} onChange={setMeetingMinutes} />
          <div className="mt-4 border-t border-border pt-4">
            <PlanPreview productSlugs={chosen} minutes={minutes} />
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint="Optional">3 · Prospect</SectionLabel>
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
          <SectionLabel hint="Pick the closest one">4 · Main pain</SectionLabel>
          <PainPicker pains={pains} productSlugs={chosen} value={painSlug} onChange={setPainSlug} />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint={roles.length ? `${roles.length} selected` : "Select all that apply"}>5 · Who is on the call</SectionLabel>
          <PersonaPicker personas={personas} value={roles} onChange={setPersonaSlugs} />
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionLabel hint={outcomes.length ? `${outcomes.length} selected` : "Optional. Select all that apply"}>
            6 · What do you expect this demo to lead to?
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
