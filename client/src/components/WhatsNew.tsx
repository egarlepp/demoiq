import { Bug, Rocket, ShieldCheck, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { CHANGELOG, CHANGELOG_CATEGORY_LABELS, groupChangelogItems, type ChangelogCategory } from "@shared/changelog";
import { Modal } from "./Modal";

const CATEGORY_ICON: Record<ChangelogCategory, LucideIcon> = {
  security: ShieldCheck,
  feature: Rocket,
  improvement: Wrench,
  fix: Bug,
};

const formatDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

/** The version chip beside the DemoIQ name; it opens the release notes. */
export function VersionChip() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="What's new"
        aria-label={`Version ${__APP_VERSION__}. What's new`}
        className="rounded px-1 py-0.5 font-mono text-[10px] leading-none text-muted hover:bg-subtle hover:text-text focus-visible:outline-2 focus-visible:outline-primary"
      >
        v{__APP_VERSION__}
      </button>
      {open && <WhatsNewDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function WhatsNewDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="What's new in DemoIQ" onClose={onClose} wide>
      <div className="max-h-[65vh] space-y-5 overflow-y-auto p-4">
        {CHANGELOG.map((entry) => (
          <section key={entry.version} aria-labelledby={`release-${entry.version}`}>
            <h3 id={`release-${entry.version}`} className="flex flex-wrap items-baseline gap-2">
              <span className="flex items-center gap-1.5 font-mono text-sm font-semibold">
                <Sparkles className="size-3.5 text-primary" aria-hidden />v{entry.version}
              </span>
              {entry.version === __APP_VERSION__ && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">This version</span>
              )}
              <span className="text-xs text-muted">{formatDate(entry.date)}</span>
            </h3>
            <div className="mt-2 space-y-2">
              {groupChangelogItems(entry.highlights).map((group) => {
                const Icon = CATEGORY_ICON[group.category];
                return (
                  <div key={group.category}>
                    <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
                      <Icon className="size-3.5" aria-hidden />
                      {CHANGELOG_CATEGORY_LABELS[group.category]}
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                      {group.items.map((item) => (
                        <li key={item.text}>{item.text}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  );
}
