import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CloudDownload, Info, XCircle } from "lucide-react";
import { useState } from "react";
import { ContentIcon } from "../components/ContentIcon";
import { Modal } from "../components/Modal";
import { Button, ErrorNote, Spinner } from "../components/ui";
import { productTitle } from "../demo/labels";
import { api } from "../lib/api";
import { inputClass } from "./fields";

interface ImportItem {
  ref: string;
  kind: "solution" | "component";
  solutionId: number;
  family: string;
  moduleLabel: string | null;
  description: string | null;
  icon: string | null;
  hasGraphic: boolean;
  match: string | null;
}

interface ImportProduct {
  slug: string;
  name: string;
  family: string;
  moduleLabel: string | null;
  icon: string | null;
  iconColor: string | null;
  image: string | null;
  status: string;
  criteriaiqRef: string | null;
}

interface ImportData {
  items: ImportItem[];
  products: ImportProduct[];
}

interface ImportResult {
  created: { ref: string; slug: string }[];
  updated: { ref: string; slug: string }[];
  skipped: { ref: string; reason: string }[];
  notes: { ref: string; note: string }[];
}

/** "new", a DemoIQ solution's slug, or "" to leave the item out. */
type Target = string;

const label = (i: Pick<ImportItem, "family" | "moduleLabel">) => (i.moduleLabel ? `${i.family} · ${i.moduleLabel}` : i.family);

function ImportDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: ["admin", "criteriaiq", "import"],
    queryFn: () => api<ImportData>("/admin/criteriaiq/import"),
    staleTime: 0,
  });
  // Choices the admin changed; the rest follow the suggestion (the matching DemoIQ solution, else add new).
  const [picked, setPicked] = useState<Record<string, Target>>({});
  const run = useMutation({
    mutationFn: (items: { ref: string; target: string }[]) =>
      api<ImportResult>("/admin/criteriaiq/import", { method: "POST", body: { items } }),
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ["catalog"] }), qc.invalidateQueries({ queryKey: ["admin"] })]),
  });

  const items = data.data?.items ?? [];
  const products = data.data?.products ?? [];
  const choice = (i: ImportItem): Target => (i.ref in picked ? picked[i.ref]! : (i.match ?? "new"));
  const chosen = items.map((i) => ({ ref: i.ref, target: choice(i) })).filter((x) => x.target !== "");
  const used = chosen.filter((x) => x.target !== "new").map((x) => x.target);
  const clash = used.find((s, n) => used.indexOf(s) !== n);
  const adding = chosen.filter((x) => x.target === "new").length;
  const itemName = (ref: string) => {
    const i = items.find((x) => x.ref === ref);
    return i ? label(i) : ref;
  };
  const productName = (slug: string) => {
    const p = products.find((x) => x.slug === slug);
    return p ? productTitle(p) : slug;
  };
  const groups = [...new Map(items.map((i) => [i.solutionId, items.filter((x) => x.solutionId === i.solutionId)])).values()];

  return (
    <Modal title="Import solutions from CriteriaIQ" onClose={onClose} wide>
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted">
          Each CriteriaIQ component comes in as a DemoIQ component under its solution's name, and a solution without
          components comes in as a solution. All of them take the CriteriaIQ solution's graphic or icon. New ones are
          added as drafts with no demo steps, so publish them once their script is written. Existing ones keep their
          name and are linked, so importing again updates them instead of adding copies.
        </p>
        {data.isPending ? (
          <Spinner />
        ) : data.isError ? (
          <ErrorNote error={data.error} />
        ) : run.data ? (
          <div className="space-y-2 text-sm" role="status">
            <p className="flex items-center gap-1.5 text-success">
              <CheckCircle2 className="size-4" aria-hidden /> Added {run.data.created.length}, updated{" "}
              {run.data.updated.length}.
            </p>
            {run.data.created.length > 0 && (
              <p className="flex items-start gap-1.5 text-muted">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                New solutions are drafts. Add their demo steps in Content, then publish them.
              </p>
            )}
            {(run.data.skipped.length > 0 || run.data.notes.length > 0) && (
              <ul className="space-y-1">
                {run.data.skipped.map((s) => (
                  <li key={s.ref} className="flex items-start gap-1.5 text-danger">
                    <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      {itemName(s.ref)}: {s.reason}
                    </span>
                  </li>
                ))}
                {run.data.notes.map((s) => (
                  <li key={`${s.ref}-note`} className="flex items-start gap-1.5 text-muted">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      {itemName(s.ref)}: {s.note}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">CriteriaIQ sent no solutions. Check that CriteriaIQ has active solutions, and that its Demo Mode matches: API keys only see demo solutions while Demo Mode is on, and only real ones while it's off.</p>
        ) : (
          <div className="max-h-[55vh] space-y-3 overflow-y-auto">
            {groups.map((group) => {
              const first = group[0]!;
              return (
                <section key={first.solutionId} className="rounded-lg border border-border">
                  <h3 className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm font-medium">
                    <ContentIcon icon={first.icon} iconColor={first.icon ? "#2563eb" : null} size="xs" fallback="product" />
                    {first.family}
                    {first.hasGraphic && <span className="text-xs font-normal text-muted">· graphic</span>}
                  </h3>
                  <ul className="divide-y divide-border">
                    {group.map((i) => {
                      const id = `ciq-import-${i.ref.replace(/:/g, "-")}`;
                      const target = choice(i);
                      return (
                        <li key={i.ref} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                          <label htmlFor={id} className="min-w-0 text-sm">
                            <span className="block truncate">{i.moduleLabel ?? "The solution itself"}</span>
                            <span className="block text-xs text-muted">{i.kind === "component" ? "Component" : "Solution"}</span>
                          </label>
                          <div className="min-w-0">
                            <select
                              id={id}
                              value={target}
                              onChange={(e) => setPicked((x) => ({ ...x, [i.ref]: e.target.value }))}
                              className={inputClass}
                            >
                              <option value="new">Add as a new {i.kind}</option>
                              <option value="">Don't import</option>
                              <optgroup label="Same as a DemoIQ solution">
                                {products.map((p) => (
                                  <option key={p.slug} value={p.slug} disabled={Boolean(p.criteriaiqRef && p.criteriaiqRef !== i.ref)}>
                                    {productTitle(p)}
                                    {p.criteriaiqRef && p.criteriaiqRef !== i.ref ? " (linked to another)" : ""}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                            {target !== "" && target !== "new" && i.match === target && (
                              <p className="mt-1 text-xs text-muted">
                                {products.find((p) => p.slug === target)?.criteriaiqRef === i.ref ? "Linked" : "Matched by name"}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
        {clash && <p className="text-sm text-danger">“{productName(clash)}” is chosen for more than one item.</p>}
        {run.isError && <ErrorNote error={run.error} />}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
        <Button type="button" onClick={onClose}>
          {run.data ? "Close" : "Cancel"}
        </Button>
        {!run.data && (
          <Button
            type="button"
            variant="primary"
            disabled={!data.data || !chosen.length || Boolean(clash) || run.isPending}
            onClick={() => run.mutate(chosen)}
          >
            <CloudDownload className="size-4" aria-hidden />
            {run.isPending
              ? "Importing…"
              : `Import ${chosen.length} (${adding} new)`}
          </Button>
        )}
      </div>
    </Modal>
  );
}

/** Admin → Integrations → CriteriaIQ: bring CriteriaIQ's solutions and components into DemoIQ. */
export function CriteriaIqImport({ ready }: { ready: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <Button type="button" size="sm" disabled={!ready} onClick={() => setOpen(true)}>
        <CloudDownload className="size-3.5" aria-hidden /> Import solutions from CriteriaIQ
      </Button>
      <span className="text-xs text-muted">
        {ready
          ? "Adds CriteriaIQ's solutions and components to DemoIQ, or links the ones DemoIQ already has."
          : "Save the CriteriaIQ URL and key first."}
      </span>
      {open && <ImportDialog onClose={() => setOpen(false)} />}
    </div>
  );
}
