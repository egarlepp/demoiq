import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCircle2, ClipboardCopy, ExternalLink, Play, Printer, RotateCcw, XCircle } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { NEXT_STEPS, expectedOutcomeLabel, type CompleteDemoBody } from "@shared/demo";
import { Button, Card, Chip, ErrorNote, SectionLabel, Spinner } from "../components/ui";
import { ContentIcon } from "../components/ContentIcon";
import { DemoTimeline } from "../demo/DemoTimeline";
import { CriteriaIqPocCard } from "../demo/CriteriaIqPocCard";
import { productTitle } from "../demo/labels";
import { summaryFor } from "../demo/summary";
import { api, type Demo, type ProductPackage } from "../lib/api";
import { useCatalog, useDemo, useProductPackage } from "../lib/queries";

export function WrapUpPage({ id }: { id: string }) {
  const demo = useDemo(id);
  const pkg = useProductPackage(demo.data?.productSlug);
  if (demo.isError) return <ErrorNote error={demo.error} />;
  if (pkg.isError) return <ErrorNote error={pkg.error} />;
  if (!demo.data || !pkg.data) return <Spinner />;
  return <WrapUp key={demo.data.id + demo.data.status} demo={demo.data} pkg={pkg.data} />;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
    setTimeout(() => setCopied(null), 2500);
  };
  return (
    <Button onClick={() => void copy()}>
      {copied === "ok" ? <Check className="size-4" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}
      {copied === "ok" ? "Copied" : copied === "fail" ? "Copy blocked, select the text instead" : "Copy summary"}
    </Button>
  );
}

/** Where the finished demo stands in ImpactIQ (nothing when ImpactIQ isn't set up). */
function ImpactIqStatus({ demo }: { demo: Demo }) {
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => api<Demo>(`/demos/${demo.id}/impactiq`, { method: "POST" }),
    onSuccess: (updated) => queryClient.setQueryData(["demo", demo.id], updated),
  });
  if (!demo.impactiqStatus) return null;
  if (demo.impactiqStatus === "pending" || retry.isPending) {
    return (
      <Card className="p-4 text-sm">
        <p className="flex items-center gap-2" role="status">
          <span className="size-3.5 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden />
          Logging this demo to ImpactIQ…
        </p>
      </Card>
    );
  }
  if (demo.impactiqStatus === "logged") {
    return (
      <Card className="border-success/40 p-4 text-sm">
        <div className="space-y-2" role="status">
          <p className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="size-4 text-success" aria-hidden /> Logged to ImpactIQ
          </p>
          <p className="text-muted">
            It's a draft on your ImpactIQ Activities list. Link the opportunity and approve it there, and ImpactIQ logs it to the CRM.
          </p>
          {demo.impactiqUrl && (
            <a href={demo.impactiqUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline">
              Open in ImpactIQ <ExternalLink className="size-3.5" aria-hidden />
            </a>
          )}
        </div>
      </Card>
    );
  }
  return (
    <Card className="border-danger/40 p-4 text-sm">
      <div className="space-y-2" role="alert">
        <p className="flex items-center gap-1.5 font-medium">
          <XCircle className="size-4 text-danger" aria-hidden /> Not logged to ImpactIQ
        </p>
        <p className="text-muted">{demo.impactiqError ?? "Something went wrong."} Your summary is saved here either way.</p>
        {retry.isError && <ErrorNote error={retry.error} />}
        <Button size="sm" onClick={() => retry.mutate()}>
          <RotateCcw className="size-4" aria-hidden /> Try again
        </Button>
      </div>
    </Card>
  );
}

function WrapUp({ demo, pkg }: { demo: Demo; pkg: ProductPackage }) {
  const catalog = useCatalog();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const done = demo.status !== "in_progress";
  const [resonated, setResonated] = useState<string[]>(demo.resonated);
  const [nextStep, setNextStep] = useState<string | null>(demo.nextStep);
  const [notes, setNotes] = useState(demo.wrapUpNotes);
  const expected = expectedOutcomeLabel(demo.expectedOutcomes, demo.expectedOutcomeOther);

  const complete = useMutation({
    mutationFn: (body: CompleteDemoBody) => api<Demo>(`/demos/${demo.id}/complete`, { method: "POST", body }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["demo", demo.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["demos"] });
    },
  });

  const summary = summaryFor(demo, pkg, catalog.data, done ? undefined : { resonated, nextStep, wrapUpNotes: notes });

  return (
    <main className="grid gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_460px] lg:px-8">
      <div className="space-y-5">
        <div>
          <p className="flex items-center gap-2 text-sm text-muted">
            <ContentIcon {...pkg.product} size="xs" />
            {productTitle(pkg.product)}
            {demo.prospectName && ` · ${demo.prospectName}`}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{done ? "Demo summary" : "Wrap up"}</h1>
          {!done && <p className="text-muted">Takes a minute. This is what goes into the summary and, once connected, ImpactIQ.</p>}
        </div>

        {!done && (
          <>
            <Card className="p-4 sm:p-5">
              <SectionLabel hint="Select all that apply">What resonated most?</SectionLabel>
              <div className="flex flex-wrap gap-2">
                {pkg.product.resonatedOptions.map((r) => (
                  <Chip key={r} selected={resonated.includes(r)} onClick={() => setResonated((v) => (v.includes(r) ? v.filter((x) => x !== r) : [...v, r]))}>
                    {r}
                  </Chip>
                ))}
              </div>
            </Card>
            <Card className="p-4 sm:p-5">
              <SectionLabel hint={expected ? `You expected: ${expected}` : undefined}>Next step agreed</SectionLabel>
              <div className="flex flex-wrap gap-2">
                {NEXT_STEPS.map((n) => (
                  <Chip key={n} selected={nextStep === n} onClick={() => setNextStep(nextStep === n ? null : n)}>
                    {n}
                  </Chip>
                ))}
              </div>
            </Card>
            <Card className="p-4 sm:p-5">
              <label>
                <SectionLabel>Notes for the AE or CRM</SectionLabel>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={4}
                  maxLength={10_000}
                  className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm"
                  placeholder="Decision makers, timelines, follow-ups…"
                />
              </label>
            </Card>
            {complete.isError && <ErrorNote error={complete.error} />}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Link href={`/demo/${demo.id}/run`} className="inline-flex items-center gap-2 px-1 py-2 text-sm text-muted hover:text-text">
                <ArrowLeft className="size-4" aria-hidden /> Back to the demo
              </Link>
              <Button
                variant="primary"
                size="lg"
                disabled={complete.isPending}
                onClick={() => complete.mutate({ resonated, nextStep: nextStep as CompleteDemoBody["nextStep"], wrapUpNotes: notes })}
              >
                <Check className="size-4" aria-hidden /> {complete.isPending ? "Saving…" : "Finish demo"}
              </Button>
            </div>
          </>
        )}

        {done && <ImpactIqStatus demo={demo} />}
        {done && <CriteriaIqPocCard demo={demo} pkg={pkg} catalog={catalog.data} />}
        {done && <DemoTimeline demo={demo} />}

        {done && (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => navigate("/demo/new")}>
              <Play className="size-4" aria-hidden /> Start another demo
            </Button>
            <Link href="/" className="inline-flex items-center px-3 text-sm text-muted hover:text-text">
              Back to demos
            </Link>
          </div>
        )}
      </div>

      <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
        <Card className="p-4">
          <SectionLabel hint={done ? undefined : "Updates as you fill this in"}>Summary</SectionLabel>
          <pre className="max-h-[55vh] overflow-auto rounded-lg bg-subtle p-3 font-sans text-sm whitespace-pre-wrap">{summary}</pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={summary} />
            <Link
              href={`/demo/${demo.id}/print`}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-3.5 py-2 text-sm font-medium hover:bg-subtle"
            >
              <Printer className="size-4" aria-hidden /> Run sheet
            </Link>
          </div>
        </Card>
      </aside>
    </main>
  );
}
