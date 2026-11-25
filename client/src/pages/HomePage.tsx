import { ArrowRight, CheckCircle2, CircleDashed, Play, XCircle } from "lucide-react";
import { ContentIcon } from "../components/ContentIcon";
import { Link } from "wouter";
import type { DemoListItem } from "../lib/api";
import { useMyDemos } from "../lib/queries";
import { formatDuration } from "@shared/demo-summary";
import { Card, ErrorNote, SectionLabel, Spinner } from "../components/ui";
import { resumePath } from "../demo/labels";

function StatusBadge({ status }: { status: DemoListItem["status"] }) {
  if (status === "completed")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-success">
        <CheckCircle2 className="size-3.5" aria-hidden /> Completed
      </span>
    );
  if (status === "abandoned")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted">
        <XCircle className="size-3.5" aria-hidden /> Ended early
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-xs text-warn">
      <CircleDashed className="size-3.5" aria-hidden /> In progress
    </span>
  );
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function HomePage() {
  const demos = useMyDemos();

  return (
    <main className="space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <section className="flex flex-col gap-6 rounded-2xl border border-border bg-surface p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
        <div className="max-w-xl space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Run a confident, paced demo</h1>
          <p className="text-muted">
            Pick the solution and who is on the call, ask a few discovery questions, then follow each step with the talk track, objection
            answers and competitor cards beside you.
          </p>
        </div>
        <Link
          href="/demo/new"
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-5 py-3 font-medium text-primary-text hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Play className="size-4" aria-hidden /> Start a demo
        </Link>
      </section>

      <section>
        <SectionLabel>Your recent demos</SectionLabel>
        {demos.isPending && <Spinner />}
        {demos.isError && <ErrorNote error={demos.error} />}
        {demos.data?.length === 0 && <p className="text-muted">No demos yet. Your demos will be listed here so you can pick up where you left off.</p>}
        {demos.data && demos.data.length > 0 && (
          <Card>
            <ul className="divide-y divide-border">
              {demos.data.map((d) => {
                const href = d.status === "in_progress" ? resumePath(d) : `/demo/${d.id}/wrap-up`;
                const duration =
                  d.startedAt && d.endedAt ? formatDuration((Date.parse(d.endedAt) - Date.parse(d.startedAt)) / 1000 - d.pausedSeconds) : null;
                return (
                  <li key={d.id}>
                    <Link href={href} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-subtle">
                      <ContentIcon icon={d.productIcon} iconColor={d.productIconColor} image={d.productImage} size="md" fallback="product" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{d.prospectName || "Unnamed prospect"}</p>
                        <p className="truncate text-sm text-muted">
                          {d.productName}
                          {d.productSlugs.length > 1 && ` + ${d.productSlugs.length - 1} more`} · {when(d.updatedAt)}
                          {duration && ` · ${duration}`}
                          {d.nextStep && ` · Next: ${d.nextStep}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <StatusBadge status={d.status} />
                        <ArrowRight className="size-4 text-muted" aria-hidden />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </section>
    </main>
  );
}
