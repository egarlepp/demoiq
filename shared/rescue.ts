import { z } from "zod";
import type { DocSearchHit } from "./doc-sources";

export const rescueAskBody = z.object({
  question: z.string().trim().min(2).max(500),
  product: z.string().trim().max(100).default(""),
  /** False when a saved answer already matched, so only documentation links are wanted (no AI call). */
  ai: z.boolean().default(true),
});

/**
 * - off: no AI provider is set up.
 * - skipped: the caller asked for documentation only.
 * - no_docs: nothing in the synced docs matched, so there was nothing to ground an answer on.
 * - answered / error: the AI ran.
 */
export type RescueAiStatus = "off" | "skipped" | "no_docs" | "answered" | "error";

export interface RescueAnswer {
  docs: DocSearchHit[];
  aiStatus: RescueAiStatus;
  /** The drafted answer; "[n]" marks cite docs[n - 1]. */
  aiText: string | null;
  /** Indexes into `docs` (from 1) that the answer cites, in order of first use. */
  cited: number[];
  aiModel: string | null;
  aiError: string | null;
}
