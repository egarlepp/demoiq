import { ArrowLeft, Printer } from "lucide-react";
import { personalise } from "@shared/personalise";
import { ContentIcon } from "../components/ContentIcon";
import { Button, ErrorNote, Spinner } from "../components/ui";
import { painLabel, personaLabels, planTitle } from "../demo/labels";
import { useCatalog, useDemo, useDemoPackage } from "../lib/queries";

/** Printable run sheet: one page per demo for prep or for leaving with the AE. */
export function RunSheetPage({ id }: { id: string }) {
  const demo = useDemo(id);
  const pkg = useDemoPackage(demo.data);
  const catalog = useCatalog();
  if (demo.isError) return <ErrorNote error={demo.error} />;
  if (pkg.isError) return <ErrorNote error={pkg.error} />;
  if (!demo.data || !pkg.data) return <Spinner />;
  const d = demo.data;
  const p = pkg.data;
  const answered = p.discovery.filter((q) => d.discoveryAnswers[q.id]);
  const totalMinutes = p.steps.reduce((n, s) => n + s.durationMinutes, 0);

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 print:max-w-none print:p-0">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <Button variant="ghost" onClick={() => history.back()}>
          <ArrowLeft className="size-4" aria-hidden /> Back
        </Button>
        <Button variant="primary" onClick={() => window.print()}>
          <Printer className="size-4" aria-hidden /> Print
        </Button>
      </div>

      <article className="space-y-6 text-sm leading-relaxed">
        <header className="border-b border-border pb-4">
          <p className="text-xs tracking-wide text-muted uppercase">DemoIQ run sheet</p>
          <h1 className="flex items-center gap-3 text-2xl font-semibold">
            <ContentIcon {...p.product} size="md" />
            {planTitle(p)}
          </h1>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">Prospect</dt>
            <dd>{d.prospectName || "Not specified"}</dd>
            <dt className="text-muted">Date</dt>
            <dd>{new Date(d.startedAt ?? d.createdAt).toLocaleDateString(undefined, { dateStyle: "long" })}</dd>
            {d.demoType && (
              <>
                <dt className="text-muted">Demo type</dt>
                <dd>{d.demoType}</dd>
              </>
            )}
            <dt className="text-muted">On the call</dt>
            <dd>{personaLabels(catalog.data, d.personaSlugs).join(", ") || "Not specified"}</dd>
            <dt className="text-muted">Main pain</dt>
            <dd>{painLabel(catalog.data, d.painSlug) ?? "Not specified"}</dd>
            {p.plan.meetingMinutes && (
              <>
                <dt className="text-muted">Meeting</dt>
                <dd>{p.plan.meetingMinutes} min</dd>
              </>
            )}
            <dt className="text-muted">Plan</dt>
            <dd>
              {p.steps.length} steps, {totalMinutes} min
            </dd>
          </dl>
        </header>

        {answered.length > 0 && (
          <section>
            <h2 className="mb-2 font-semibold">Discovery</h2>
            <ul className="list-disc space-y-1 pl-5">
              {answered.map((q) => (
                <li key={q.id}>
                  {q.question} <strong>{d.discoveryAnswers[q.id]}</strong>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="space-y-4">
          <h2 className="font-semibold">Steps</h2>
          {p.steps.map((s, i) => (
            <div key={s.id} className="break-inside-avoid rounded-lg border border-border p-3">
              <h3 className="flex items-center gap-2 font-semibold">
                <ContentIcon icon={s.icon} iconColor={s.iconColor} size="xs" />
                {i + 1}. {s.title} <span className="font-normal text-muted">· {s.durationMinutes} min{s.optional ? " · optional" : ""}</span>
              </h3>
              {s.doSteps.length > 0 && (
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  {s.doSteps.map((a, j) => (
                    <li key={j}>
                      <strong>{a.action}</strong>
                      {a.nav && <span className="text-muted"> · {a.nav}</span>}
                    </li>
                  ))}
                </ol>
              )}
              {s.keyPoints.length > 0 && <p className="mt-2"><span className="text-muted">Land:</span> {s.keyPoints.join(" · ")}</p>}
              {s.checkIn && <p className="mt-1"><span className="text-muted">Check in:</span> “{personalise(s.checkIn, d.prospectName)}”</p>}
              {d.stepNotes[s.id]?.trim() && <p className="mt-1"><span className="text-muted">Notes:</span> {d.stepNotes[s.id]}</p>}
            </div>
          ))}
        </section>

        {p.cut.some((c) => c.reason === "time") && (
          <section className="break-inside-avoid">
            <h2 className="mb-1 font-semibold">Left out to fit the meeting</h2>
            <p className="text-muted">
              {p.cut
                .filter((c) => c.reason === "time")
                .map((c) => `${c.step.title} (${c.step.durationMinutes} min)`)
                .join(" · ")}
            </p>
          </section>
        )}

        {p.product.closingQuestion && (
          <section className="break-inside-avoid">
            <h2 className="mb-1 font-semibold">Closing question</h2>
            <p>“{personalise(p.product.closingQuestion, d.prospectName)}”</p>
          </section>
        )}

        {p.objections.length > 0 && (
          <section className="break-inside-avoid">
            <h2 className="mb-2 font-semibold">Likely objections</h2>
            <dl className="space-y-2">
              {p.objections.map((o) => (
                <div key={o.id}>
                  <dt className="font-medium">“{o.question}”</dt>
                  <dd className="text-muted">{o.answer}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </article>
    </main>
  );
}
