import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, Clock, Flag, Keyboard, Lightbulb, MessageCircleQuestion, Pause, Play, Search, SkipForward, Target } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Redirect, useLocation } from "wouter";
import { formatDuration } from "@shared/demo-summary";
import { personalise } from "@shared/personalise";
import { ContentIcon } from "../components/ContentIcon";
import { Modal } from "../components/Modal";
import { Button, Card, ErrorNote, Kbd, Spinner, cx } from "../components/ui";
import { productTitle } from "../demo/labels";
import { QuickSearch, type SearchHit } from "../demo/QuickSearch";
import { ToolsPanel, type ToolTab } from "../demo/ToolsPanel";
import { pausedSecondsSoFar } from "../demo/summary";
import { useStepClock } from "../demo/useStepClock";
import { api, type Demo, type KbEntry, type ProductPackage, type Step } from "../lib/api";
import { useDemo, useKb, useProductPackage } from "../lib/queries";
import { useAutosave, type SaveState } from "../lib/useAutosave";

export function RunPage({ id }: { id: string }) {
  const demo = useDemo(id);
  const pkg = useProductPackage(demo.data?.productSlug);
  const kb = useKb(demo.data?.productSlug);
  if (demo.isError) return <ErrorNote error={demo.error} />;
  if (pkg.isError) return <ErrorNote error={pkg.error} />;
  if (!demo.data || !pkg.data || !kb.data) return <Spinner label="Loading demo…" />;
  if (demo.data.status !== "in_progress") return <Redirect to={`/demo/${id}/wrap-up`} replace />;
  if (pkg.data.steps.length === 0) return <p className="p-6 text-muted">This solution has no demo steps yet.</p>;
  // Keyed on id so the clock and local state reset if the presenter opens another demo.
  return <Runner key={id} demo={demo.data} pkg={pkg.data} kb={kb.data} />;
}

const SHORTCUTS: [string[], string][] = [
  [["→", "J"], "Next step"],
  [["←", "K"], "Previous step"],
  [["S"], "Skip step"],
  [["P"], "Pause or resume"],
  [["Ctrl", "K"], "Search this demo"],
  [["/"], "Ask Rescue Me"],
  [["N"], "Notes for this step"],
  [["?"], "Show shortcuts"],
];

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)));
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === "idle") return null;
  return (
    <span className={cx("text-xs", state === "error" ? "text-danger" : "text-muted")} role="status">
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Not saved, retrying"}
    </span>
  );
}

function StepPace({ seconds, minutes }: { seconds: number; minutes: number }) {
  const target = minutes * 60;
  const ratio = target ? seconds / target : 0;
  const tone = ratio > 1.25 ? "text-danger" : ratio > 1 ? "text-warn" : "text-muted";
  return (
    <span className={cx("inline-flex items-center gap-1 text-sm tabular-nums", tone)} title="Time on this step vs its target">
      <Clock className="size-3.5" aria-hidden /> {formatDuration(seconds)} / {minutes}:00
    </span>
  );
}

function StepBody({ step, prospect }: { step: Step; prospect: string }) {
  return (
    <div className="space-y-5">
      {step.why && (
        <div className="flex gap-2 rounded-lg border border-info/30 bg-info/10 p-3 text-sm">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <p>
            <span className="font-medium">Why this step: </span>
            {step.why}
          </p>
        </div>
      )}

      {step.talkTrack.length > 0 && (
        <section aria-label="Talk track" className="space-y-3">
          <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Say</h3>
          {step.talkTrack.map((t, i) => (
            <p key={i} className="text-[17px] leading-relaxed">
              {personalise(t, prospect)}
            </p>
          ))}
        </section>
      )}

      {step.doSteps.length > 0 && (
        <section aria-label="Actions" className="space-y-2">
          <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Do</h3>
          <ol className="space-y-2">
            {step.doSteps.map((d, i) => (
              <li key={i} className="flex gap-3 rounded-lg bg-subtle p-3 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface text-xs font-semibold">{i + 1}</span>
                <div className="space-y-1">
                  <p className="font-medium">{d.action}</p>
                  {d.nav && <p className="text-muted">{d.nav}</p>}
                  {d.tip && <p className="text-xs text-warn">Tip: {d.tip}</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {step.keyPoints.length > 0 && (
        <section aria-label="Key points" className="space-y-2">
          <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Land these points</h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {step.keyPoints.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <Target className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {p}
              </li>
            ))}
          </ul>
        </section>
      )}

      {step.checkIn && (
        <div className="flex gap-2 rounded-lg border border-success/30 bg-success/10 p-3 text-sm">
          <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          <p>
            <span className="font-medium">Check in: </span>“{personalise(step.checkIn, prospect)}”
          </p>
        </div>
      )}
    </div>
  );
}

function Runner({ demo, pkg, kb }: { demo: Demo; pkg: ProductPackage; kb: KbEntry[] }) {
  const [, navigate] = useLocation();
  const steps = pkg.steps;
  const { save, flush, state: saveState } = useAutosave(demo.id);
  const [index, setIndex] = useState(() => Math.min(demo.currentStepIndex, steps.length - 1));
  const [skipped, setSkipped] = useState<string[]>(demo.skippedStepIds);
  const [notes, setNotes] = useState<Record<string, string>>(demo.stepNotes);
  const [mentioned, setMentioned] = useState<string[]>(demo.competitorsMentioned);
  const [visited, setVisited] = useState<Set<number>>(() => new Set(Array.from({ length: demo.currentStepIndex + 1 }, (_, i) => i)));
  const [tab, setTab] = useState<ToolTab>("rescue");
  const [openObjection, setOpenObjection] = useState<string | null>(null);
  const [openCompetitor, setOpenCompetitor] = useState<string | null>(null);
  const [pinnedKb, setPinnedKb] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const rescueInput = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  const queryClient = useQueryClient();
  const pauseToggle = useMutation({
    mutationFn: (action: "pause" | "resume") => api<Demo>(`/demos/${demo.id}/${action}`, { method: "POST" }),
    onSuccess: (updated) => queryClient.setQueryData(["demo", demo.id], updated),
  });
  // Shown as paused the moment the button is pressed; the server keeps the real times.
  const paused = pauseToggle.isPending ? pauseToggle.variables === "pause" : Boolean(demo.pausedAt);

  const step = steps[index]!;
  const clock = useStepClock(demo.stepSeconds, step.id, paused);
  const { commit, switchTo } = clock;
  const startedAt = demo.startedAt ? Date.parse(demo.startedAt) : Date.parse(demo.createdAt);
  const pausedFor = pausedSecondsSoFar(demo, clock.now);
  const elapsed = Math.max(0, Math.round((clock.now - startedAt) / 1000 - pausedFor));
  const thisPause = demo.pausedAt ? Math.max(0, Math.round((clock.now - Date.parse(demo.pausedAt)) / 1000)) : 0;

  const togglePause = useCallback(async () => {
    if (pauseToggle.isPending) return;
    const action = paused ? "resume" : "pause";
    // Bank the step time before the pause so nothing is lost if the page is closed while paused.
    if (action === "pause") {
      save({ stepSeconds: commit() }, { immediate: true });
      await flush();
    }
    pauseToggle.mutate(action);
  }, [commit, flush, pauseToggle, paused, save]);
  const targetMinutes = useMemo(() => steps.filter((s) => !skipped.includes(s.id)).reduce((n, s) => n + s.durationMinutes, 0), [steps, skipped]);
  const overallTone = elapsed > targetMinutes * 60 ? "text-danger" : elapsed > targetMinutes * 60 - 240 ? "text-warn" : "text-text";

  // Persist the running step time every 30s so a crash loses at most that much.
  useEffect(() => {
    const t = setInterval(() => save({ stepSeconds: commit() }), 30_000);
    return () => clearInterval(t);
  }, [commit, save]);

  const goTo = useCallback(
    (next: number, opts?: { skip?: boolean }) => {
      if (paused || next < 0 || next >= steps.length || next === index) return;
      const current = steps[index]!;
      // Skipping marks the step you leave; going to a step means you are showing it, so it is no longer skipped.
      const target = steps[next]!.id;
      const nextSkipped = (opts?.skip ? [...new Set([...skipped, current.id])] : skipped).filter((s) => s !== target);
      setSkipped(nextSkipped);
      setIndex(next);
      setVisited((v) => new Set(v).add(next));
      save({ currentStepIndex: next, stepSeconds: switchTo(steps[next]!.id), skippedStepIds: nextSkipped }, { immediate: true });
      mainRef.current?.scrollTo({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    [switchTo, index, paused, save, skipped, steps],
  );

  const endDemo = useCallback(async () => {
    save({ stepSeconds: commit(), currentStepIndex: index });
    await flush();
    navigate(`/demo/${demo.id}/wrap-up`);
  }, [commit, demo.id, flush, index, navigate, save]);

  const pick = (hit: SearchHit) => {
    setSearchOpen(false);
    if (hit.kind === "step") goTo(hit.index);
    if (hit.kind === "objection") {
      setTab("objections");
      setOpenObjection(hit.id);
    }
    if (hit.kind === "competitor") {
      setTab("competitors");
      setOpenCompetitor(hit.id);
    }
    if (hit.kind === "kb") {
      setTab("rescue");
      setPinnedKb(hit.id);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (searchOpen || helpOpen || isTyping(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key;
      if (k === "p") void togglePause();
      else if (paused) return;
      else if (k === "ArrowRight" || k === "j") goTo(index + 1);
      else if (k === "ArrowLeft" || k === "k") goTo(index - 1);
      else if (k === "s") goTo(index + 1, { skip: true });
      else if (k === "?") setHelpOpen(true);
      else if (k === "/") {
        e.preventDefault();
        setTab("rescue");
        setPinnedKb(null);
        requestAnimationFrame(() => rescueInput.current?.focus());
      } else if (k === "n") {
        e.preventDefault();
        notesRef.current?.focus();
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, helpOpen, index, paused, searchOpen, togglePause]);

  const isLast = index === steps.length - 1;
  const doneCount = [...visited].filter((i) => i < index && !skipped.includes(steps[i]!.id)).length;

  return (
    <div className="px-3 py-3 sm:px-4 lg:px-6">
      {/* Demo bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <ContentIcon {...pkg.product} size="md" fallback="product" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{productTitle(pkg.product)}</p>
            <p className="truncate text-xs text-muted">{demo.prospectName || "Unnamed prospect"}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SaveIndicator state={saveState} />
          <span
            className={cx("font-mono text-lg font-semibold tabular-nums", paused ? "text-warn" : overallTone)}
            title="Elapsed vs target for the steps not skipped. Paused time doesn't count."
          >
            {formatDuration(elapsed)}
            <span className="ml-1 text-xs font-normal text-muted">/ {targetMinutes} min</span>
          </span>
          <Button
            size="sm"
            variant={paused ? "primary" : "secondary"}
            onClick={() => void togglePause()}
            disabled={pauseToggle.isPending}
            title={paused ? "Resume the demo (P)" : "Pause the demo and its clock (P)"}
          >
            {paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
            {paused ? "Resume" : "Pause"}
          </Button>
          <Button size="sm" onClick={() => setSearchOpen(true)} title="Search this demo (Ctrl+K)">
            <Search className="size-4" aria-hidden /> <span className="hidden sm:inline">Search</span> <Kbd>Ctrl K</Kbd>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setHelpOpen(true)} title="Keyboard shortcuts (?)">
            <Keyboard className="size-4" aria-hidden />
            <span className="sr-only">Keyboard shortcuts</span>
          </Button>
          <Button size="sm" variant="danger" onClick={() => void endDemo()}>
            <Flag className="size-4" aria-hidden /> End demo
          </Button>
        </div>
      </div>

      {/* Progress */}
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={index + 1} aria-label="Demo progress">
        <div className="h-full bg-primary transition-all" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
      </div>

      {pauseToggle.isError && (
        <div className="mb-3">
          <ErrorNote error={pauseToggle.error} />
        </div>
      )}
      {paused && (
        <div
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3"
          role="status"
          aria-live="polite"
        >
          <p className="flex items-center gap-2 text-sm">
            <Pause className="size-4 text-warn" aria-hidden />
            <span>
              <span className="font-semibold">Demo paused</span>
              {demo.pausedAt && <span className="tabular-nums"> for {formatDuration(thisPause)}</span>}. The clock is stopped and
              steps are locked until you resume.
            </span>
          </p>
          <Button variant="primary" onClick={() => void togglePause()} disabled={pauseToggle.isPending}>
            <Play className="size-4" aria-hidden /> Resume
          </Button>
        </div>
      )}

      <div className={cx("grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)_400px]", paused && "[&_nav]:opacity-60")}>
        {/* Step rail */}
        <nav aria-label="Demo steps" className="lg:sticky lg:top-16 lg:self-start">
          <label className="block lg:hidden">
            <span className="sr-only">Jump to step</span>
            <select value={index} disabled={paused} onChange={(e) => goTo(Number(e.target.value))} className="w-full rounded-lg border border-border bg-surface px-3 py-2">
              {steps.map((s, i) => (
                <option key={s.id} value={i}>
                  {i + 1}. {s.title}
                  {skipped.includes(s.id) ? " (skipped)" : ""}
                </option>
              ))}
            </select>
          </label>
          <Card className="hidden p-1.5 lg:block">
            <ol className="space-y-0.5">
              {steps.map((s, i) => {
                const isSkipped = skipped.includes(s.id);
                const isDone = i < index && !isSkipped && visited.has(i);
                return (
                  <li key={s.id}>
                    <button
                      onClick={() => goTo(i)}
                      disabled={paused}
                      aria-current={i === index ? "step" : undefined}
                      className={cx(
                        "flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-sm",
                        i === index ? "bg-primary/10 font-medium text-text" : "text-muted hover:bg-subtle hover:text-text",
                      )}
                    >
                      <span
                        className={cx(
                          "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                          i === index ? "bg-primary text-primary-text" : isDone ? "bg-success text-bg" : "bg-subtle",
                        )}
                      >
                        {isDone ? <Check className="size-3" aria-label="Done" /> : i + 1}
                      </span>
                      <ContentIcon icon={s.icon} iconColor={s.iconColor} size="xs" />
                      <span className={cx("flex-1", isSkipped && "line-through opacity-70")}>
                        {s.title}
                        <span className="block text-xs font-normal text-muted">
                          {s.durationMinutes} min{s.optional ? " · optional" : ""}
                          {clock.secondsOn(s.id) > 0 && i !== index ? ` · ${formatDuration(clock.secondsOn(s.id))}` : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="px-2 pt-2 pb-1 text-xs text-muted">
              {doneCount} done{skipped.length ? ` · ${skipped.length} skipped` : ""}
            </p>
          </Card>
        </nav>

        {/* Current step */}
        <Card className="p-4 sm:p-6">
          <div ref={mainRef}>
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <ContentIcon icon={step.icon} iconColor={step.iconColor} size="lg" />
                <div>
                <p className="text-sm text-muted">
                  Step {index + 1} of {steps.length}
                  {step.optional && <span className="ml-2 rounded bg-subtle px-1.5 py-0.5 text-xs">Optional</span>}
                </p>
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{step.title}</h1>
                </div>
              </div>
              <StepPace seconds={clock.secondsOn(step.id)} minutes={step.durationMinutes} />
            </div>

            <StepBody step={step} prospect={demo.prospectName} />

            {isLast && pkg.product.closingQuestion && (
              <div className="mt-5 rounded-xl border-2 border-primary/50 bg-primary/10 p-4">
                <p className="text-xs font-semibold tracking-wide text-primary uppercase">Closing question</p>
                <p className="mt-1 text-lg">“{personalise(pkg.product.closingQuestion, demo.prospectName)}”</p>
              </div>
            )}

            <label className="mt-6 block">
              <span className="text-xs font-semibold tracking-wide text-muted uppercase">
                Notes for this step <span className="font-normal normal-case">(goes into the summary)</span>
              </span>
              <textarea
                ref={notesRef}
                value={notes[step.id] ?? ""}
                onChange={(e) => {
                  const next = { ...notes, [step.id]: e.target.value };
                  setNotes(next);
                  save({ stepNotes: next });
                }}
                rows={2}
                placeholder="What the prospect said, questions to follow up…"
                className="mt-1 w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm"
              />
            </label>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              <Button onClick={() => goTo(index - 1)} disabled={paused || index === 0}>
                <ArrowLeft className="size-4" aria-hidden /> Back
              </Button>
              <div className="flex gap-2">
                {!isLast && (
                  <Button variant="ghost" onClick={() => goTo(index + 1, { skip: true })} disabled={paused}>
                    <SkipForward className="size-4" aria-hidden /> Skip
                  </Button>
                )}
                {isLast ? (
                  <Button variant="primary" onClick={() => void endDemo()}>
                    Wrap up <ArrowRight className="size-4" aria-hidden />
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => goTo(index + 1)} disabled={paused}>
                    Next: {steps[index + 1]!.title} <ArrowRight className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        {/* Tools */}
        <Card className="overflow-hidden lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:self-start">
          <ToolsPanel
            ref={rescueInput}
            pkg={pkg}
            kb={kb}
            tab={tab}
            onTab={(t) => {
              setTab(t);
              if (t === "rescue") setPinnedKb(null);
            }}
            openObjection={openObjection}
            onOpenObjection={setOpenObjection}
            openCompetitor={openCompetitor}
            onOpenCompetitor={setOpenCompetitor}
            pinnedKb={pinnedKb}
            competitorsMentioned={mentioned}
            onToggleMentioned={(label) => {
              const next = mentioned.includes(label) ? mentioned.filter((m) => m !== label) : [...mentioned, label];
              setMentioned(next);
              save({ competitorsMentioned: next });
            }}
            discovery={pkg.discovery}
            answers={demo.discoveryAnswers}
            onRescueQuery={(question, kbEntryId) => save({ rescueQuery: { question, kbEntryId } }, { immediate: true })}
          />
        </Card>
      </div>

      {searchOpen && <QuickSearch pkg={pkg} kb={kb} onPick={pick} onClose={() => setSearchOpen(false)} />}
      {helpOpen && (
        <Modal title="Keyboard shortcuts" onClose={() => setHelpOpen(false)}>
          <ul className="divide-y divide-border">
            {SHORTCUTS.map(([keys, label]) => (
              <li key={label} className="flex items-center justify-between px-4 py-2.5 text-sm">
                {label}
                <span className="flex gap-1">
                  {keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  );
}
