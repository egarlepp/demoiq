import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Tracks seconds spent on each step. `base` is what the server already has; time on
 * the current step accrues from `enteredAt` and is folded into the totals by `commit`.
 * While `paused`, no time accrues.
 */
export function useStepClock(base: Record<string, number>, currentStepId: string | undefined, paused = false) {
  const totals = useRef<Record<string, number>>({ ...base });
  const enteredAt = useRef<number>(Date.now());
  const stepRef = useRef<string | undefined>(currentStepId);
  const pausedRef = useRef(paused);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  /** Folds time on the current step into the totals and returns a copy to save. */
  const commit = useCallback((): Record<string, number> => {
    const step = stepRef.current;
    const t = Date.now();
    if (step && !pausedRef.current)
      totals.current[step] = (totals.current[step] ?? 0) + Math.round((t - enteredAt.current) / 1000);
    enteredAt.current = t;
    return { ...totals.current };
  }, []);

  // Pausing banks the time so far; resuming starts counting again from now.
  useEffect(() => {
    if (paused === pausedRef.current) return;
    if (paused) commit();
    else enteredAt.current = Date.now();
    pausedRef.current = paused;
  }, [paused, commit]);

  /** Switches the clock to another step, committing the time on the old one first. */
  const switchTo = useCallback(
    (stepId: string | undefined): Record<string, number> => {
      const snapshot = commit();
      stepRef.current = stepId;
      return snapshot;
    },
    [commit],
  );

  const secondsOn = (stepId: string): number =>
    (totals.current[stepId] ?? 0) +
    (stepId === stepRef.current && !pausedRef.current ? Math.max(0, Math.round((now - enteredAt.current) / 1000)) : 0);

  return { now, commit, switchTo, secondsOn };
}
