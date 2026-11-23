import { PenLine } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { formatDuration } from "@shared/demo-summary";
import { Card, ErrorNote, SectionLabel, Spinner } from "../components/ui";
import { useContentList, useInsights } from "./adminApi";
import { inputClass } from "./fields";
import { formatDate } from "./format";

const WINDOWS = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </Card>
  );
}

function Panel({ title, hint, empty, children }: { title: string; hint?: string; empty: boolean; children: ReactNode }) {
  return (
    <section>
      <SectionLabel hint={hint}>{title}</SectionLabel>
      <Card className="overflow-x-auto">{empty ? <p className="p-4 text-sm text-muted">Nothing yet for this period.</p> : children}</Card>
    </section>
  );
}

const th = "px-4 py-2 text-left text-xs font-medium text-muted";
const td = "px-4 py-2 align-top";
const num = "px-4 py-2 text-right tabular-nums align-top";
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");
const dur = (s: number | null) => (s === null ? "–" : formatDuration(s));

export function UsagePage() {
  const [days, setDays] = useState(30);
  const [product, setProduct] = useState("");
  const products = useContentList("product");
  const report = useInsights(days, product);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Usage</h1>
          <p className="text-sm text-muted">How demos are going, and which content needs work.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label>
            <span className="sr-only">Period</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={inputClass}>
              {WINDOWS.map((w) => (
                <option key={w.days} value={w.days}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Product</span>
            <select value={product} onChange={(e) => setProduct(e.target.value)} className={inputClass}>
              <option value="">All products</option>
              {(products.data ?? []).map((p) => (
                <option key={String(p.slug)} value={String(p.slug)}>
                  {String(p.name)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {report.isPending ? (
        <Spinner />
      ) : report.isError ? (
        <ErrorNote error={report.error} />
      ) : (
        (() => {
          const r = report.data;
          const maxNext = Math.max(1, ...r.nextSteps.map((n) => n.count));
          return (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Demos started" value={String(r.totals.started)} note={r.totals.inProgress ? `${r.totals.inProgress} still open` : undefined} />
                <Stat
                  label="Finished with a wrap-up"
                  value={r.totals.completionRate === null ? "–" : `${Math.round(r.totals.completionRate * 100)}%`}
                  note={`${r.totals.completed} completed, ${r.totals.abandoned} abandoned`}
                />
                <Stat label="Average length" value={dur(r.totals.avgDurationSeconds)} note="Completed demos" />
                <Stat label="Unanswered questions" value={String(r.unanswered.reduce((n, u) => n + u.count, 0))} note="Rescue Me found no answer" />
              </div>

              <Panel title="Rescue Me questions with no answer" hint="Most asked first" empty={!r.unanswered.length}>
                <table className="w-full text-sm">
                  <thead className="border-b border-border">
                    <tr>
                      <th className={th}>Question</th>
                      <th className={`${th} text-right`}>Asked</th>
                      <th className={th}>Last asked</th>
                      <th className={th}>
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {r.unanswered.map((u) => (
                      <tr key={u.question}>
                        <td className={td}>{u.question}</td>
                        <td className={num}>{u.count}</td>
                        <td className={`${td} whitespace-nowrap text-muted`}>{formatDate(u.lastAskedAt)}</td>
                        <td className={`${td} text-right`}>
                          <Link
                            href={`/admin/content/kb/new?question=${encodeURIComponent(u.question)}`}
                            className="inline-flex items-center gap-1 whitespace-nowrap text-primary hover:underline"
                          >
                            <PenLine className="size-3.5" aria-hidden /> Write answer
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>

              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Most-skipped steps" hint="Share of finished demos" empty={!r.skippedSteps.length}>
                  <table className="w-full text-sm">
                    <thead className="border-b border-border">
                      <tr>
                        <th className={th}>Step</th>
                        <th className={`${th} text-right`}>Skipped</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {r.skippedSteps.map((s) => (
                        <tr key={s.stepId}>
                          <td className={td}>
                            <Link href={`/admin/content/step/${s.stepId}?product=${s.productSlug}`} className="hover:underline">
                              {s.title}
                            </Link>
                            <span className="block text-xs text-muted">{s.productName}</span>
                          </td>
                          <td className={num}>
                            {pct(s.skipped, s.demos)} <span className="text-xs text-muted">({s.skipped} of {s.demos})</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>

                <Panel title="Steps that run long" hint="Average vs planned minutes" empty={!r.slowSteps.length}>
                  <table className="w-full text-sm">
                    <thead className="border-b border-border">
                      <tr>
                        <th className={th}>Step</th>
                        <th className={`${th} text-right`}>Average</th>
                        <th className={`${th} text-right`}>Planned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {r.slowSteps.map((s) => (
                        <tr key={s.stepId}>
                          <td className={td}>
                            <Link href={`/admin/content/step/${s.stepId}?product=${s.productSlug}`} className="hover:underline">
                              {s.title}
                            </Link>
                          </td>
                          <td className={num}>{s.avgMinutes} min</td>
                          <td className={`${num} text-muted`}>{s.plannedMinutes} min</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>

                <Panel title="Demos by product" empty={!r.byProduct.length}>
                  <table className="w-full text-sm">
                    <thead className="border-b border-border">
                      <tr>
                        <th className={th}>Product</th>
                        <th className={`${th} text-right`}>Started</th>
                        <th className={`${th} text-right`}>Completed</th>
                        <th className={`${th} text-right`}>Avg length</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {r.byProduct.map((p) => (
                        <tr key={p.productSlug}>
                          <td className={td}>{p.name}</td>
                          <td className={num}>{p.started}</td>
                          <td className={num}>{p.completed}</td>
                          <td className={num}>{dur(p.avgDurationSeconds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>

                <Panel title="Agreed next steps" hint="Completed demos" empty={!r.nextSteps.length}>
                  <ul className="space-y-2.5 p-4 text-sm">
                    {r.nextSteps.map((n) => (
                      <li key={n.nextStep} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3">
                        <span className="truncate" title={n.nextStep}>
                          {n.nextStep}
                        </span>
                        <span className="h-2 rounded-r bg-subtle" aria-hidden>
                          <span className="block h-2 rounded-r bg-primary" style={{ width: `${(n.count / maxNext) * 100}%` }} />
                        </span>
                        <span className="tabular-nums">{n.count}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>

              <Panel title="Presenters" empty={!r.presenters.length}>
                <table className="w-full text-sm">
                  <thead className="border-b border-border">
                    <tr>
                      <th className={th}>Name</th>
                      <th className={`${th} text-right`}>Started</th>
                      <th className={`${th} text-right`}>Completed</th>
                      <th className={th}>Last demo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {r.presenters.map((p) => (
                      <tr key={p.userId}>
                        <td className={td}>
                          {p.displayName}
                          <span className="block text-xs text-muted">{p.email}</span>
                        </td>
                        <td className={num}>{p.started}</td>
                        <td className={num}>{p.completed}</td>
                        <td className={`${td} whitespace-nowrap text-muted`}>{formatDate(p.lastDemoAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            </>
          );
        })()
      )}
    </div>
  );
}
