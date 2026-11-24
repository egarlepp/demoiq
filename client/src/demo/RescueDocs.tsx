import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileText, Sparkles } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { DocSearchHit } from "@shared/doc-sources";
import type { RescueAnswer } from "@shared/rescue";
import { api } from "../lib/api";

const SAFE_RESPONSE = "Great question. I want to give you the right answer, so let me have our SE follow up with you directly.";

/** Search snippets mark matched words with ⟦ ⟧. */
function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split(/⟦|⟧/).map((p, i) =>
        i % 2 ? (
          <mark key={i} className="rounded bg-warn/20 px-0.5 text-text">
            {p}
          </mark>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

/** Turns "[2]" and "[1, 3]" in an AI answer into links to those sources. */
function CitedText({ text, docs }: { text: string; docs: DocSearchHit[] }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    parts.push(text.slice(last, m.index));
    const nums = m[1]!.split(",").map((s) => Number(s.trim()));
    parts.push(
      <sup key={m.index} className="ml-0.5 space-x-0.5">
        {nums.map((n) => {
          const d = docs[n - 1];
          return d ? (
            <a key={n} href={d.url} target="_blank" rel="noreferrer" title={d.title} className="font-medium text-primary hover:underline">
              {n}
            </a>
          ) : (
            <span key={n}>{n}</span>
          );
        })}
      </sup>,
    );
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

function DocLink({ hit, n, snippet }: { hit: DocSearchHit; n?: number; snippet?: boolean }) {
  return (
    <li className="text-sm">
      <a href={hit.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1.5 font-medium hover:underline">
        {n ? (
          <span className="w-4 shrink-0 text-right text-xs text-muted tabular-nums">{n}</span>
        ) : (
          <FileText className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
        )}
        <span>
          {hit.title}
          {hit.heading && hit.heading !== hit.title ? ` › ${hit.heading}` : ""}
        </span>
        <ExternalLink className="mt-1 size-3 shrink-0 text-muted" aria-hidden />
      </a>
      <p className={n ? "ml-5.5 text-xs text-muted" : "ml-5 text-xs text-muted"}>{hit.sourceName}</p>
      {snippet && (
        <p className="mt-0.5 ml-5 text-muted">
          <Snippet text={hit.snippet} />
        </p>
      )}
    </li>
  );
}

/**
 * The documentation half of Rescue Me. With a saved answer, it lists related doc pages. Without
 * one, it shows an AI answer drafted from the synced docs (when an AI provider is set up), or
 * the best doc passages, or the safe response when nothing matched.
 */
export function RescueDocs({ question, product, hasSavedAnswer }: { question: string; product: string; hasSavedAnswer: boolean }) {
  const res = useQuery({
    queryKey: ["rescue", product, question, hasSavedAnswer],
    queryFn: () => api<RescueAnswer>("/rescue/ask", { method: "POST", body: { question, product, ai: !hasSavedAnswer } }),
    staleTime: 10 * 60_000,
    retry: false,
  });

  if (res.isPending) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted" role="status">
        <span className="size-3.5 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden />
        {hasSavedAnswer ? "Looking for related docs…" : "Searching the docs…"}
      </p>
    );
  }

  const data = res.data;
  const docs = data?.docs ?? [];

  if (hasSavedAnswer) {
    if (!docs.length) return null;
    return (
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-wide text-muted uppercase">Related docs</p>
        <ul className="space-y-1.5">
          {docs.slice(0, 3).map((d) => (
            <DocLink key={d.chunkId} hit={d} />
          ))}
        </ul>
      </div>
    );
  }

  if (data?.aiStatus === "answered" && data.aiText) {
    const cited = data.cited.length ? data.cited : docs.map((_, i) => i + 1).slice(0, 3);
    return (
      <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
        <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
          <Sparkles className="size-3.5" aria-hidden /> Drafted from the docs by AI
        </p>
        <p className="text-sm leading-relaxed">
          <CitedText text={data.aiText} docs={docs} />
        </p>
        <ul className="space-y-1.5 border-t border-primary/20 pt-2">
          {cited.map((n) => (
            <DocLink key={n} hit={docs[n - 1]!} n={n} />
          ))}
        </ul>
        <p className="text-xs text-muted">
          Check the source before you quote a version or a limit. The question is saved with this demo so the team can add a saved answer.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
        <p className="font-medium">{docs.length ? "No saved answer, but the docs cover it." : "No saved answer for that."}</p>
        {!docs.length && <p className="mt-1">Safe response: “{SAFE_RESPONSE}”</p>}
        {data?.aiStatus === "error" && <p className="mt-1 text-xs text-muted">The AI answer didn't work: {data.aiError}</p>}
        {res.isError && <p className="mt-1 text-xs text-muted">The documentation search didn't work: {res.error.message}</p>}
        <p className="mt-2 text-xs text-muted">The question is saved with this demo so the team can add an answer.</p>
      </div>
      {docs.length > 0 && (
        <ul className="space-y-2.5">
          {docs.slice(0, 3).map((d) => (
            <DocLink key={d.chunkId} hit={d} snippet />
          ))}
        </ul>
      )}
    </div>
  );
}
