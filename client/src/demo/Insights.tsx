import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import type { DiscoveryQuestion } from "../lib/api";

const STYLE = {
  ok: { Icon: CheckCircle2, cls: "text-success" },
  warn: { Icon: AlertTriangle, cls: "text-warn" },
  info: { Icon: Info, cls: "text-info" },
} as const;

/** The "demo focus" list: what each discovery answer means for the demo. */
export function Insights({ questions, answers }: { questions: DiscoveryQuestion[]; answers: Record<string, string> }) {
  const items = questions.flatMap((q) => {
    const opt = q.options.find((o) => o.label === answers[q.id]);
    return opt && opt.impactText ? [{ id: q.id, type: opt.impactType, text: opt.impactText }] : [];
  });
  if (items.length === 0) return <p className="text-sm text-muted">Answer discovery questions to see where to focus.</p>;
  return (
    <ul className="space-y-2.5">
      {items.map(({ id, type, text }) => {
        const { Icon, cls } = STYLE[type];
        return (
          <li key={id} className="flex gap-2 text-sm">
            <Icon className={`mt-0.5 size-4 shrink-0 ${cls}`} aria-label={type} />
            <span>{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
