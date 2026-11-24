import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Flag, History, Pause, Play, SkipForward, StepForward, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { formatDuration } from "@shared/demo-summary";
import { Card, ErrorNote, SectionLabel } from "../components/ui";
import { api, type Demo, type DemoEvent } from "../lib/api";

function describe(e: DemoEvent): { icon: ReactNode; text: string } {
  const step = e.stepTitle ? `${(e.stepIndex ?? 0) + 1}. ${e.stepTitle}` : "";
  switch (e.kind) {
    case "started":
      return {
        icon: <Flag className="size-4 text-primary" aria-hidden />,
        text: step ? `Started on ${step}` : "Started",
      };
    case "step":
      return e.detail.skippedFrom
        ? {
            icon: <SkipForward className="size-4 text-warn" aria-hidden />,
            text: `Skipped ${e.detail.fromStepTitle ?? "a step"}, went to ${step}`,
          }
        : { icon: <StepForward className="size-4 text-muted" aria-hidden />, text: `Went to ${step}` };
    case "paused":
      return { icon: <Pause className="size-4 text-warn" aria-hidden />, text: step ? `Paused on ${step}` : "Paused" };
    case "resumed":
      return {
        icon: <Play className="size-4 text-success" aria-hidden />,
        text: `Resumed after ${formatDuration(e.detail.pausedSeconds ?? 0)}`,
      };
    case "completed":
      return { icon: <CheckCircle2 className="size-4 text-success" aria-hidden />, text: "Finished" };
    case "abandoned":
      return { icon: <XCircle className="size-4 text-danger" aria-hidden />, text: "Abandoned" };
  }
}

/** When the demo started, every step it moved to, each pause, and how it ended. */
export function DemoTimeline({ demo }: { demo: Demo }) {
  const events = useQuery({
    queryKey: ["demo-events", demo.id, demo.status],
    queryFn: () => api<DemoEvent[]>(`/demos/${demo.id}/events`),
  });
  if (events.isError) return <ErrorNote error={events.error} />;
  if (!events.data?.length) return null;
  const start = Date.parse(events.data[0]!.at);
  const clock = (at: string) =>
    new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

  return (
    <Card className="p-4 sm:p-5">
      <SectionLabel
        hint={demo.pauseCount ? `Paused ${demo.pauseCount}× · ${formatDuration(demo.pausedSeconds)}` : undefined}
      >
        <span className="inline-flex items-center gap-1.5">
          <History className="size-4" aria-hidden /> Timeline
        </span>
      </SectionLabel>
      <ol className="divide-y divide-border text-sm">
        {events.data.map((e) => {
          const { icon, text } = describe(e);
          return (
            <li key={e.id} className="flex items-center gap-3 py-2">
              <span className="w-14 shrink-0 font-mono text-xs text-muted tabular-nums" title={clock(e.at)}>
                +{formatDuration((Date.parse(e.at) - start) / 1000)}
              </span>
              {icon}
              <span className="min-w-0 flex-1">{text}</span>
              <span className="hidden shrink-0 text-xs text-muted sm:inline">{clock(e.at)}</span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
