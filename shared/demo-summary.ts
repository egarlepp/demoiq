/** Plain-text demo summary for pasting into a CRM, email or chat. */
export interface SummaryInput {
  productName: string;
  prospectName: string;
  date: Date;
  /** Time the demo ran, not counting pauses. */
  durationSeconds: number;
  pausedSeconds?: number;
  pauseCount?: number;
  expectedOutcome?: string | null;
  demoType?: string | null;
  /** The meeting length the plan was fitted to. */
  meetingMinutes?: number | null;
  personaLabels: string[];
  painLabel: string | null;
  discovery: { question: string; answer: string }[];
  stepsShown: string[];
  stepsSkipped: string[];
  competitorsMentioned: string[];
  resonated: string[];
  nextStep: string | null;
  notes: string;
  stepNotes: { step: string; note: string }[];
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function buildDemoSummary(i: SummaryInput): string {
  const list = (items: string[]) => (items.length ? items.join(", ") : "None");
  const lines = [
    `DemoIQ: ${i.productName}`,
    ...(i.demoType ? [`Demo type: ${i.demoType}`] : []),
    `Prospect: ${i.prospectName.trim() || "Not specified"}`,
    ...(i.meetingMinutes ? [`Meeting length: ${i.meetingMinutes} min`] : []),
    `Date: ${i.date.toISOString().slice(0, 10)}`,
    `Duration: ${formatDuration(i.durationSeconds)}${
      i.pauseCount ? ` (paused ${i.pauseCount === 1 ? "once" : `${i.pauseCount} times`}, ${formatDuration(i.pausedSeconds ?? 0)}, not counted)` : ""
    }`,
    `On the call: ${list(i.personaLabels)}`,
    `Main pain: ${i.painLabel ?? "Not specified"}`,
    `What resonated: ${list(i.resonated)}`,
    ...(i.expectedOutcome ? [`Expected outcome${i.expectedOutcome.includes("; ") ? "s" : ""}: ${i.expectedOutcome}`] : []),
    `Next step agreed: ${i.nextStep ?? "Not recorded"}`,
    `Competitors mentioned: ${list(i.competitorsMentioned)}`,
    `Steps shown: ${list(i.stepsShown)}`,
  ];
  if (i.stepsSkipped.length) lines.push(`Steps skipped: ${list(i.stepsSkipped)}`);
  if (i.discovery.length) {
    lines.push("", "Discovery:");
    for (const d of i.discovery) lines.push(`- ${d.question} ${d.answer}`);
  }
  if (i.stepNotes.length) {
    lines.push("", "Notes by step:");
    for (const n of i.stepNotes) lines.push(`- ${n.step}: ${n.note.trim()}`);
  }
  if (i.notes.trim()) lines.push("", "Notes:", i.notes.trim());
  return lines.join("\n");
}
