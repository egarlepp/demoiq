import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { useState } from "react";
import { Redirect, useLocation } from "wouter";
import { Button, Card, ErrorNote, SectionLabel, Spinner, cx } from "../components/ui";
import { Insights } from "../demo/Insights";
import { ContentIcon } from "../components/ContentIcon";
import { productTitle } from "../demo/labels";
import { api, type Demo } from "../lib/api";
import { useDemo, useProductPackage } from "../lib/queries";
import { useAutosave } from "../lib/useAutosave";

export function DiscoveryPage({ id }: { id: string }) {
  const demo = useDemo(id);
  const pkg = useProductPackage(demo.data?.productSlug);
  if (demo.isError) return <ErrorNote error={demo.error} />;
  if (pkg.isError) return <ErrorNote error={pkg.error} />;
  if (!demo.data || !pkg.data) return <Spinner />;
  return <Discovery demo={demo.data} pkg={pkg.data} />;
}

function Discovery({ demo, pkg }: { demo: Demo; pkg: NonNullable<ReturnType<typeof useProductPackage>["data"]> }) {
  const [, navigate] = useLocation();
  const { save, flush } = useAutosave(demo.id);
  const [answers, setAnswers] = useState<Record<string, string>>(demo.discoveryAnswers);
  const questions = pkg.discovery;
  const firstOpen = questions.find((q) => !answers[q.id])?.id ?? questions[0]?.id ?? null;
  const [open, setOpen] = useState<string | null>(firstOpen);
  const answered = questions.filter((q) => answers[q.id]).length;

  const start = useMutation({
    mutationFn: async () => {
      await flush();
      return api<Demo>(`/demos/${demo.id}`, { method: "PATCH", body: { started: true } });
    },
    onSuccess: () => navigate(`/demo/${demo.id}/run`),
  });

  if (demo.status !== "in_progress") return <Redirect to={`/demo/${demo.id}/wrap-up`} replace />;

  const choose = (qid: string, label: string) => {
    const next = { ...answers, [qid]: label };
    setAnswers(next);
    save({ discoveryAnswers: next });
    const idx = questions.findIndex((q) => q.id === qid);
    const following = questions.slice(idx + 1).find((q) => !next[q.id]);
    setOpen(following?.id ?? null);
  };

  return (
    <main className="grid gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:px-8">
      <div className="space-y-4">
        <div>
          <p className="flex items-center gap-2 text-sm text-muted"><ContentIcon {...pkg.product} size="xs" />{productTitle(pkg.product)}{demo.prospectName && ` · ${demo.prospectName}`}</p>
          <h1 className="text-2xl font-semibold tracking-tight">Quick discovery</h1>
          <p className="text-muted">About two minutes. Your answers shape which steps to emphasise and which objections to expect.</p>
        </div>

        {questions.length === 0 && <p className="text-muted">This solution has no discovery questions yet.</p>}

        <div className="space-y-2">
          {questions.map((q, i) => {
            const isOpen = open === q.id;
            const answer = answers[q.id];
            const impact = q.options.find((o) => o.label === answer);
            return (
              <Card key={q.id} className={cx(isOpen && "ring-1 ring-primary/40")}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : q.id)}
                  className="flex w-full items-start gap-3 p-4 text-left"
                >
                  <span
                    className={cx(
                      "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      answer ? "bg-success text-bg" : "bg-subtle text-muted",
                    )}
                  >
                    {answer ? <Check className="size-3.5" aria-label="Answered" /> : i + 1}
                  </span>
                  <span className="flex-1">
                    <span className="block font-medium">{q.question}</span>
                    {answer && !isOpen && <span className="block text-sm text-muted">{answer}</span>}
                  </span>
                  <ChevronDown className={cx("mt-1 size-4 text-muted transition-transform", isOpen && "rotate-180")} aria-hidden />
                </button>
                {isOpen && (
                  <div className="space-y-3 px-4 pb-4 sm:pl-13">
                    {q.hint && <p className="rounded-lg bg-subtle px-3 py-2 text-sm text-muted">{q.hint}</p>}
                    <div className="grid gap-2 sm:grid-cols-2">
                      {q.options.map((o) => (
                        <button
                          key={o.label}
                          type="button"
                          aria-pressed={answer === o.label}
                          onClick={() => choose(q.id, o.label)}
                          className={cx(
                            "rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                            answer === o.label ? "border-primary bg-primary/10" : "border-border hover:border-primary/60",
                          )}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                    {impact?.impactText && <p className="text-sm"><span className="font-medium">So:</span> {impact.impactText}</p>}
                  </div>
                )}
              </Card>
            );
          })}
        </div>

        {start.isError && <ErrorNote error={start.error} />}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => start.mutate()} disabled={start.isPending}>
            Skip discovery
          </Button>
          <Button variant="primary" size="lg" onClick={() => start.mutate()} disabled={start.isPending}>
            Launch demo <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <Card className="p-4">
          <SectionLabel hint={`${answered} of ${questions.length} answered`}>Demo focus</SectionLabel>
          <Insights questions={questions} answers={answers} />
        </Card>
      </aside>
    </main>
  );
}
