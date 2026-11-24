import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, FlaskConical, Send } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { CriteriaIqRequestBody } from "@shared/demo";
import { Button, Card, Chip, ErrorNote, SectionLabel } from "../components/ui";
import {
  api,
  type Catalog,
  type CriteriaIqOption,
  type CriteriaIqOptions,
  type Demo,
  type ProductPackage,
} from "../lib/api";
import { painLabel, productTitle } from "./labels";

const DAY_MS = 24 * 60 * 60 * 1000;
const inputClass = "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm";

/** yyyy-MM-dd, in the presenter's own time zone, `days` from today. */
function dateFromToday(days: number): string {
  const d = new Date(Date.now() + days * DAY_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Solutions whose name matches the product shown, so the usual case needs no clicks. */
function matchingSolutions(solutions: CriteriaIqOption[], pkg: ProductPackage): number[] {
  const names = [pkg.product.name, pkg.product.moduleLabel ?? "", productTitle(pkg.product)].map(norm).filter(Boolean);
  return solutions
    .filter((s) => names.some((n) => n === norm(s.name) || n.includes(norm(s.name)) || norm(s.name).includes(n)))
    .map((s) => s.id);
}

function defaultReasons(demo: Demo, catalog: Catalog | undefined): string {
  const lines: string[] = [];
  const pain = painLabel(catalog, demo.painSlug);
  if (pain) lines.push(`Main pain: ${pain}`);
  if (demo.resonated.length) lines.push(`What resonated in the demo: ${demo.resonated.join(", ")}`);
  if (demo.wrapUpNotes.trim()) lines.push(demo.wrapUpNotes.trim());
  return lines.join("\n").slice(0, 5_000);
}

function Requested({ demo }: { demo: Demo }) {
  return (
    <Card className="border-success/40 p-4 text-sm">
      <div className="space-y-2" role="status">
        <p className="flex items-center gap-1.5 font-medium">
          <CheckCircle2 className="size-4 text-success" aria-hidden /> POC requested in CriteriaIQ
        </p>
        <p className="text-muted">CriteriaIQ told the account team. Its team turns the request into a project.</p>
        {demo.criteriaiqUrl && (
          <a
            href={demo.criteriaiqUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
          >
            Open the request in CriteriaIQ <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
      </div>
    </Card>
  );
}

/**
 * Wrap-up → Request a POC in CriteriaIQ. Shown for a finished demo whose next step is a POC or
 * trial, once an admin has connected CriteriaIQ; after the request, it links to it.
 */
export function CriteriaIqPocCard({
  demo,
  pkg,
  catalog,
}: {
  demo: Demo;
  pkg: ProductPackage;
  catalog: Catalog | undefined;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const [accountQuery, setAccountQuery] = useState(demo.prospectName.trim());
  const [account, setAccount] = useState<CriteriaIqOption | null>(null);
  const [solutionIds, setSolutionIds] = useState<number[] | null>(null);
  const [startDate, setStartDate] = useState(() => dateFromToday(14));
  const [endDate, setEndDate] = useState(() => dateFromToday(44));
  // Null until edited, so the prefill picks up the catalog once it loads.
  const [reasonsDraft, setTopReasons] = useState<string | null>(null);
  const topReasons = reasonsDraft ?? defaultReasons(demo, catalog);
  const [compellingEvent, setCompellingEvent] = useState("");
  const query = useDebounced(accountQuery.trim(), 300);

  const wanted = demo.nextStep === "POC or trial" && !demo.criteriaiqRequestId;
  const options = useQuery({
    queryKey: ["criteriaiq-options", demo.id, query.length >= 2 ? query : ""],
    queryFn: () => api<CriteriaIqOptions>(`/demos/${demo.id}/criteriaiq/options?account=${encodeURIComponent(query)}`),
    enabled: wanted,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const solutions = options.data?.solutions ?? [];
  const selected = solutionIds ?? matchingSolutions(solutions, pkg);

  const submit = useMutation({
    mutationFn: (body: CriteriaIqRequestBody) => api<Demo>(`/demos/${demo.id}/criteriaiq`, { method: "POST", body }),
    onSuccess: (updated) => queryClient.setQueryData(["demo", demo.id], updated),
  });

  if (demo.criteriaiqRequestId) return <Requested demo={demo} />;
  if (!wanted) return null;
  // Not connected: stay out of the way. Any other failure is shown, so the presenter knows why.
  if (options.data && !options.data.configured) return null;
  if (!options.data) {
    if (options.isError) {
      return (
        <Card className="p-4 text-sm">
          <p className="mb-2 font-medium">Request a POC in CriteriaIQ</p>
          <ErrorNote error={options.error} />
        </Card>
      );
    }
    return null;
  }

  const accounts = options.data.accounts;
  const missing = [
    !account && "an account",
    selected.length === 0 && "a solution",
    !topReasons.trim() && "why they want a POC",
    !compellingEvent.trim() && "the compelling event",
    endDate < startDate && "an end date on or after the start",
  ].filter(Boolean) as string[];

  return (
    <Card className="p-4 sm:p-5">
      <form
        aria-labelledby={`${formId}-title`}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!account || missing.length) return;
          submit.mutate({
            customerId: account.id,
            solutionIds: selected,
            startDate,
            endDate,
            topReasons,
            compellingEvent,
          });
        }}
      >
        <div>
          <h2 id={`${formId}-title`} className="flex items-center gap-2 font-semibold">
            <FlaskConical className="size-4 text-primary" aria-hidden /> Request a POC in CriteriaIQ
          </h2>
          <p className="text-sm text-muted">
            The next step is a POC or trial. This files an evaluation request under your name and tells the account
            team.
          </p>
        </div>

        <div>
          <label htmlFor={`${formId}-account`}>
            <SectionLabel hint="Type 2 or more letters">Account</SectionLabel>
          </label>
          {account ? (
            <div className="flex flex-wrap items-center gap-2">
              <Chip selected onClick={() => setAccount(null)} title="Pick another account">
                {account.name}
              </Chip>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAccount(null)}>
                Change
              </Button>
            </div>
          ) : (
            <>
              <input
                id={`${formId}-account`}
                value={accountQuery}
                onChange={(e) => setAccountQuery(e.target.value)}
                maxLength={200}
                autoComplete="off"
                className={inputClass}
                placeholder="Search CriteriaIQ accounts"
              />
              <div className="mt-2 flex flex-wrap gap-2" aria-live="polite">
                {query.length < 2 ? null : options.isFetching && accounts.length === 0 ? (
                  <span className="text-sm text-muted">Searching…</span>
                ) : accounts.length === 0 ? (
                  <span className="text-sm text-muted">No active CriteriaIQ account matches “{query}”.</span>
                ) : (
                  accounts.map((a) => (
                    <Chip key={a.id} selected={false} onClick={() => setAccount(a)}>
                      {a.name}
                    </Chip>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        <div>
          <SectionLabel hint="Select all that apply">Solutions to evaluate</SectionLabel>
          {solutions.length === 0 ? (
            <p className="text-sm text-muted">
              CriteriaIQ has no active solutions yet. Ask a CriteriaIQ admin to add them.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {solutions.map((s) => (
                <Chip
                  key={s.id}
                  selected={selected.includes(s.id)}
                  onClick={() =>
                    setSolutionIds(selected.includes(s.id) ? selected.filter((x) => x !== s.id) : [...selected, s.id])
                  }
                >
                  {s.name}
                </Chip>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <SectionLabel>Start date</SectionLabel>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
              className={inputClass}
            />
          </label>
          <label className="block">
            <SectionLabel>End date</SectionLabel>
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
              className={inputClass}
            />
          </label>
        </div>

        <label className="block">
          <SectionLabel>Why they want a POC</SectionLabel>
          <textarea
            value={topReasons}
            onChange={(e) => setTopReasons(e.target.value)}
            rows={4}
            maxLength={5_000}
            className={inputClass}
          />
        </label>

        <label className="block">
          <SectionLabel>Compelling event</SectionLabel>
          <textarea
            value={compellingEvent}
            onChange={(e) => setCompellingEvent(e.target.value)}
            rows={2}
            maxLength={5_000}
            className={inputClass}
            placeholder="An audit, a renewal, a deadline…"
          />
        </label>

        {submit.isError && <ErrorNote error={submit.error} />}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={submit.isPending || missing.length > 0}>
            <Send className="size-4" aria-hidden /> {submit.isPending ? "Sending…" : "Request the POC"}
          </Button>
          {missing.length > 0 && <span className="text-sm text-muted">Still needed: {missing.join(", ")}.</span>}
        </div>
      </form>
    </Card>
  );
}
