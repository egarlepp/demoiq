import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { UpdateDemoBody } from "@shared/demo";
import { api, type Demo } from "./api";

export type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * Batches demo changes and PATCHes them after a short pause. Pending changes are
 * flushed on unmount and when the tab is hidden, so closing the laptop mid-demo
 * keeps what was typed.
 */
export function useAutosave(demoId: string, delayMs = 800) {
  const queryClient = useQueryClient();
  const pending = useRef<UpdateDemoBody>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [state, setState] = useState<SaveState>("idle");

  const flush = useCallback(
    async (opts?: { keepalive?: boolean }) => {
      clearTimeout(timer.current);
      const body = pending.current;
      if (Object.keys(body).length === 0) return;
      pending.current = {};
      setState("saving");
      try {
        const updated = await api<Demo>(`/demos/${demoId}`, { method: "PATCH", body, keepalive: opts?.keepalive });
        queryClient.setQueryData(["demo", demoId], updated);
        setState("saved");
      } catch {
        // Put the changes back (newer edits win) so the next save retries them.
        pending.current = { ...body, ...pending.current };
        setState("error");
      }
    },
    [demoId, queryClient],
  );

  const save = useCallback(
    (patch: UpdateDemoBody, opts?: { immediate?: boolean }) => {
      pending.current = { ...pending.current, ...patch };
      clearTimeout(timer.current);
      if (opts?.immediate) void flush();
      else timer.current = setTimeout(() => void flush(), delayMs);
    },
    [delayMs, flush],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush({ keepalive: true });
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush({ keepalive: true });
    };
  }, [flush]);

  return { save, flush, state };
}
