import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Tracks seconds spent on each step. `base` is what the server already has; time on
 * the current step accrues from `enteredAt` and is folded into the totals by `commit`.
 */
export function useStepClock(base: Record<string, number>, currentStepId: string | undefined) {
  const totals = useRef<Record<string, number>>({ ...base });
  const enteredAt = useRef<number>(Date.now());
  const stepRef = useRef<string | undefined>(currentStepId);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  /** Folds time on the current step into the totals and returns a copy to save. */
  const commit = useCallback((): Record<string, number> => {
    const step = stepRef.current;
    const t = Date.now();
    if (step) totals.current[step] = (totals.current[step] ?? 0) + Math.round((t - enteredAt.current) / 1000);
    enteredAt.current = t;
    return { ...totals.current };
  }, []);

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
    (totals.current[stepId] ?? 0) + (stepId === stepRef.current ? Math.max(0, Math.round((now - enteredAt.current) / 1000)) : 0);

  return { now, commit, switchTo, secondsOn };
}
