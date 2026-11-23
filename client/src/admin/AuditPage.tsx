import { useState } from "react";
import { Card, ErrorNote, Spinner, cx } from "../components/ui";
import { useAudit } from "./adminApi";
import { inputClass } from "./fields";
import { formatDateTime } from "./format";

const LIMITS = [100, 250, 500];

function detailText(detail: Record<string, unknown>): string {
  const parts = Object.entries(detail)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  return parts.join(" · ");
}

export function AuditPage() {
  const [limit, setLimit] = useState(100);
  const [query, setQuery] = useState("");
  const audit = useAudit(limit);
  const q = query.trim().toLowerCase();
  const rows = (audit.data ?? []).filter(
    (a) => !q || [a.actorEmail, a.action, a.targetType, a.targetId, detailText(a.detail)].some((v) => v?.toLowerCase().includes(q)),
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted">Every sign-in, content change, user change and setting change, newest first.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by person, action or item" aria-label="Filter audit log" className={cx(inputClass, "max-w-sm")} />
        <label>
          <span className="sr-only">Entries to load</span>
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className={cx(inputClass, "w-auto")}>
            {LIMITS.map((l) => (
              <option key={l} value={l}>
                Latest {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      {audit.isPending ? (
        <Spinner />
      ) : audit.isError ? (
        <ErrorNote error={audit.error} />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border">
              <tr className="text-left text-xs text-muted">
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-4 py-2 font-medium">Who</th>
                <th className="px-4 py-2 font-medium">What</th>
                <th className="px-4 py-2 font-medium">Item</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((a) => (
                <tr key={a.id} className="align-top">
                  <td className="px-4 py-2 whitespace-nowrap text-muted">{formatDateTime(a.at)}</td>
                  <td className="px-4 py-2">{a.actorEmail ?? <span className="text-muted">system</span>}</td>
                  <td className="px-4 py-2 font-mono text-xs">{a.action}</td>
                  <td className="max-w-md px-4 py-2 text-xs break-words text-muted">
                    {[a.targetType, a.targetId].filter(Boolean).join(" ")}
                    {Object.keys(a.detail).length > 0 && <span className="block">{detailText(a.detail)}</span>}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-4 text-muted">
                    Nothing matches.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
