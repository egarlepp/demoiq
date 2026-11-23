import { BookOpen, ChevronDown, Compass, LifeBuoy, MessageSquareWarning, Swords } from "lucide-react";
import { forwardRef, useMemo, useState, type FormEvent } from "react";
import { searchKb } from "@shared/kb-search";
import { Chip, cx } from "../components/ui";
import type { DiscoveryQuestion, KbEntry, ProductPackage } from "../lib/api";
import { Insights } from "./Insights";

export type ToolTab = "focus" | "objections" | "competitors" | "rescue";

const TABS: { id: ToolTab; label: string; Icon: typeof Compass }[] = [
  { id: "rescue", label: "Rescue Me", Icon: LifeBuoy },
  { id: "objections", label: "Objections", Icon: MessageSquareWarning },
  { id: "competitors", label: "Competitors", Icon: Swords },
  { id: "focus", label: "Focus", Icon: Compass },
];

interface Props {
  pkg: ProductPackage;
  kb: KbEntry[];
  tab: ToolTab;
  onTab: (t: ToolTab) => void;
  openObjection: string | null;
  onOpenObjection: (id: string | null) => void;
  openCompetitor: string | null;
  onOpenCompetitor: (id: string | null) => void;
  pinnedKb: string | null;
  competitorsMentioned: string[];
  onToggleMentioned: (label: string) => void;
  discovery: DiscoveryQuestion[];
  answers: Record<string, string>;
  onRescueQuery: (question: string, kbEntryId: string | null) => void;
}

function Rescue({
  pkg,
  kb,
  pinnedKb,
  onRescueQuery,
  inputRef,
}: Pick<Props, "pkg" | "kb" | "pinnedKb" | "onRescueQuery"> & { inputRef: React.Ref<HTMLInputElement> }) {
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [browse, setBrowse] = useState(false);
  const matches = useMemo(() => (asked ? searchKb(kb, pkg.product.slug, asked) : []), [kb, pkg.product.slug, asked]);
  const pinned = pinnedKb ? kb.find((k) => k.id === pinnedKb) : undefined;

  const ask = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setAsked(q);
    const best = searchKb(kb, pkg.product.slug, q, 1)[0];
    onRescueQuery(q, best?.entry.id ?? null);
  };

  const shown = pinned && !asked ? [{ entry: pinned, score: 1 }] : matches;

  return (
    <div className="space-y-3">
      <form onSubmit={ask} className="flex gap-2">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type the prospect's question"
          aria-label="Prospect's question"
          className="min-w-0 flex-1 rounded-lg border border-border bg-bg px-3 py-2 text-sm"
        />
        <button className="rounded-lg bg-primary px-3 text-sm font-medium text-primary-text">Find</button>
      </form>
      {shown.map(({ entry }) => (
        <div key={entry.id} className="rounded-lg border border-border p-3">
          <p className="text-sm font-medium">{entry.question}</p>
          <p className="mt-1 text-sm">{entry.answer}</p>
          <p className="mt-2 text-xs text-muted">From the knowledge base</p>
        </div>
      ))}
      {asked && matches.length === 0 && (
        <div className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
          <p className="font-medium">No saved answer for that.</p>
          <p className="mt-1">
            Safe response: “Great question. I want to give you the right answer, so let me have our SE follow up with you directly.”
          </p>
          <p className="mt-2 text-xs text-muted">The question is saved with this demo so the team can add an answer.</p>
        </div>
      )}
      <button type="button" onClick={() => setBrowse((b) => !b)} className="flex items-center gap-1 text-sm text-primary hover:underline">
        <BookOpen className="size-3.5" aria-hidden /> {browse ? "Hide" : "Browse"} all {kb.length} answers
      </button>
      {browse && (
        <ul className="space-y-2">
          {kb.map((k) => (
            <li key={k.id}>
              <details className="rounded-lg border border-border px-3 py-2 text-sm">
                <summary className="cursor-pointer font-medium">{k.question}</summary>
                <p className="mt-1">{k.answer}</p>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const ToolsPanel = forwardRef<HTMLInputElement, Props>(function ToolsPanel(props, rescueInputRef) {
  const { pkg, tab, onTab } = props;
  return (
    <div className="flex h-full flex-col">
      <div role="tablist" aria-label="Demo tools" className="grid grid-cols-4 gap-1 border-b border-border p-1.5">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            role="tab"
            id={`tool-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`tool-panel-${id}`}
            onClick={() => onTab(id)}
            className={cx(
              "flex min-w-0 flex-col items-center gap-0.5 rounded-md px-1 py-1.5 text-xs",
              tab === id ? "bg-subtle font-medium text-text" : "text-muted hover:text-text",
            )}
          >
            <Icon className="size-4" aria-hidden />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`tool-panel-${tab}`} aria-labelledby={`tool-tab-${tab}`} className="flex-1 overflow-y-auto p-3">
        {tab === "rescue" && (
          <Rescue pkg={pkg} kb={props.kb} pinnedKb={props.pinnedKb} onRescueQuery={props.onRescueQuery} inputRef={rescueInputRef} />
        )}

        {tab === "objections" && (
          <ul className="space-y-2">
            {pkg.objections.length === 0 && <li className="text-sm text-muted">No objections saved for this product yet.</li>}
            {pkg.objections.map((o) => {
              const open = props.openObjection === o.id;
              return (
                <li key={o.id} className="rounded-lg border border-border">
                  <button
                    aria-expanded={open}
                    onClick={() => props.onOpenObjection(open ? null : o.id)}
                    className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-sm font-medium"
                  >
                    “{o.question}”
                    <ChevronDown className={cx("mt-0.5 size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
                  </button>
                  {open && <p className="px-3 pb-3 text-sm">{o.answer}</p>}
                </li>
              );
            })}
          </ul>
        )}

        {tab === "competitors" && (
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-xs text-muted">Mentioned on the call? Tap to record it.</p>
              <div className="flex flex-wrap gap-2">
                {pkg.competitors.map((c) => (
                  <Chip key={c.id} selected={props.competitorsMentioned.includes(c.competitorLabel)} onClick={() => props.onToggleMentioned(c.competitorLabel)}>
                    {c.competitorLabel}
                  </Chip>
                ))}
              </div>
            </div>
            {pkg.competitors.length === 0 && <p className="text-sm text-muted">No competitor cards for this product yet.</p>}
            {pkg.competitors.map((c) => {
              const open = props.openCompetitor === c.id || props.competitorsMentioned.includes(c.competitorLabel);
              return (
                <div key={c.id} className="rounded-lg border border-border">
                  <button
                    aria-expanded={open}
                    onClick={() => props.onOpenCompetitor(props.openCompetitor === c.id ? null : c.id)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-semibold"
                  >
                    <span>
                      <span className="mr-1.5 rounded bg-danger/15 px-1.5 py-0.5 text-[11px] font-bold text-danger">VS</span>
                      {c.competitorLabel}
                    </span>
                    <ChevronDown className={cx("size-4 text-muted transition-transform", open && "rotate-180")} aria-hidden />
                  </button>
                  {open && (
                    <ul className="space-y-2 px-3 pb-3">
                      {c.points.map((p) => (
                        <li key={p.headline} className="text-sm">
                          <p className="font-medium">{p.headline}</p>
                          <p className="text-muted">{p.detail}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {tab === "focus" && <Insights questions={props.discovery} answers={props.answers} />}
      </div>
    </div>
  );
});
