import { expectedOutcomeLabel } from "@shared/demo";
import { buildDemoSummary } from "@shared/demo-summary";
import type { Catalog, Demo, ProductPackage } from "../lib/api";
import { painLabel, personaLabels, productTitle } from "./labels";

export function summaryFor(demo: Demo, pkg: ProductPackage, catalog: Catalog | undefined, overrides?: Partial<Pick<Demo, "resonated" | "nextStep" | "wrapUpNotes">>): string {
  const d = { ...demo, ...overrides };
  const start = d.startedAt ? Date.parse(d.startedAt) : Date.parse(d.createdAt);
  const end = d.endedAt ? Date.parse(d.endedAt) : Date.now();
  const shown = pkg.steps.filter((s) => (d.stepSeconds[s.id] ?? 0) > 0 && !d.skippedStepIds.includes(s.id));
  return buildDemoSummary({
    productName: productTitle(pkg.product),
    prospectName: d.prospectName,
    date: new Date(start),
    durationSeconds: Math.max(0, (end - start) / 1000 - pausedSecondsSoFar(d, end)),
    pausedSeconds: pausedSecondsSoFar(d, end),
    pauseCount: d.pauseCount,
    expectedOutcome: expectedOutcomeLabel(d.expectedOutcomes, d.expectedOutcomeOther),
    demoType: d.demoType,
    personaLabels: personaLabels(catalog, d.personaSlugs),
    painLabel: painLabel(catalog, d.painSlug),
    discovery: pkg.discovery.filter((q) => d.discoveryAnswers[q.id]).map((q) => ({ question: q.question, answer: d.discoveryAnswers[q.id]! })),
    stepsShown: shown.map((s) => s.title),
    stepsSkipped: pkg.steps.filter((s) => d.skippedStepIds.includes(s.id)).map((s) => s.title),
    competitorsMentioned: d.competitorsMentioned,
    resonated: d.resonated,
    nextStep: d.nextStep,
    notes: d.wrapUpNotes,
    stepNotes: pkg.steps.filter((s) => d.stepNotes[s.id]?.trim()).map((s) => ({ step: s.title, note: d.stepNotes[s.id]! })),
  });
}

/** Paused time up to `at`, including a pause still open. */
export function pausedSecondsSoFar(demo: Pick<Demo, "pausedSeconds" | "pausedAt">, at: number): number {
  return demo.pausedSeconds + (demo.pausedAt ? Math.max(0, (at - Date.parse(demo.pausedAt)) / 1000) : 0);
}
