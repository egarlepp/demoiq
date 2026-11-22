import { BookOpen, ListOrdered, MessageSquareWarning, Swords } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { Modal } from "../components/Modal";
import { cx } from "../components/ui";
import type { KbEntry, ProductPackage } from "../lib/api";

export type SearchHit =
  | { kind: "step"; index: number; title: string; snippet: string }
  | { kind: "objection"; id: string; title: string; snippet: string }
  | { kind: "competitor"; id: string; title: string; snippet: string }
  | { kind: "kb"; id: string; title: string; snippet: string };

const ICONS = { step: ListOrdered, objection: MessageSquareWarning, competitor: Swords, kb: BookOpen } as const;
const KIND_LABEL = { step: "Step", objection: "Objection", competitor: "Competitor", kb: "Rescue Me" } as const;

function snippetAround(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
  if (!Number.isFinite(at)) return text.slice(0, 110);
  const start = Math.max(0, at - 40);
  return `${start > 0 ? "…" : ""}${text.slice(start, start + 120)}${start + 120 < text.length ? "…" : ""}`;
}

/** Every term must appear somewhere in the item's text; titles that match rank first. */
export function searchPackage(pkg: ProductPackage, kb: KbEntry[], query: string): SearchHit[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: (SearchHit & { rank: number })[] = [];
  const consider = (hit: SearchHit, title: string, body: string) => {
    const all = `${title} ${body}`.toLowerCase();
    if (!terms.every((t) => all.includes(t))) return;
    const rank = terms.filter((t) => title.toLowerCase().includes(t)).length;
    hits.push({ ...hit, snippet: snippetAround(body || title, terms), rank });
  };
  pkg.steps.forEach((s, index) =>
    consider(
      { kind: "step", index, title: `${index + 1}. ${s.title}`, snippet: "" },
      s.title,
      [...s.talkTrack, ...s.doSteps.flatMap((d) => [d.action, d.nav, d.tip]), ...s.keyPoints, s.why, s.checkIn].join(" "),
    ),
  );
  pkg.objections.forEach((o) => consider({ kind: "objection", id: o.id, title: o.question, snippet: "" }, o.question, o.answer));
  pkg.competitors.forEach((c) =>
    consider(
      { kind: "competitor", id: c.id, title: `vs ${c.competitorLabel}`, snippet: "" },
      c.competitorLabel,
      c.points.map((p) => `${p.headline} ${p.detail}`).join(" "),
    ),
  );
  kb.forEach((k) => consider({ kind: "kb", id: k.id, title: k.question, snippet: "" }, `${k.question} ${k.keywords.join(" ")}`, k.answer));
  return hits.sort((a, b) => b.rank - a.rank).slice(0, 30);
}

export function QuickSearch({ pkg, kb, onPick, onClose }: { pkg: ProductPackage; kb: KbEntry[]; onPick: (hit: SearchHit) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const hits = useMemo(() => searchPackage(pkg, kb, query), [pkg, kb, query]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, hits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && hits[active]) {
      e.preventDefault();
      onPick(hits[active]);
    }
  };

  return (
    <Modal title="Search this demo" onClose={onClose} wide>
      <div className="p-3">
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
          placeholder="Steps, objections, competitors, answers…"
          aria-label="Search"
          aria-controls="quick-search-results"
          className="w-full rounded-lg border border-border bg-bg px-3 py-2"
        />
      </div>
      <ul id="quick-search-results" role="listbox" className="max-h-[50vh] overflow-y-auto border-t border-border">
        {query && hits.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Nothing matches “{query}”.</li>}
        {hits.map((h, i) => {
          const Icon = ICONS[h.kind];
          return (
            <li key={`${h.kind}-${"id" in h ? h.id : h.index}`} role="option" aria-selected={i === active}>
              <button
                onMouseEnter={() => setActive(i)}
                onClick={() => onPick(h)}
                className={cx("flex w-full gap-3 px-4 py-2.5 text-left", i === active && "bg-subtle")}
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{h.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {KIND_LABEL[h.kind]} · {h.snippet}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
