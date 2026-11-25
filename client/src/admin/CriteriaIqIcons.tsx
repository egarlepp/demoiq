import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ImageDown, XCircle } from "lucide-react";
import { useState } from "react";
import { ContentIcon } from "../components/ContentIcon";
import { Modal } from "../components/Modal";
import { Button, ErrorNote, Spinner } from "../components/ui";
import { productTitle } from "../demo/labels";
import { api } from "../lib/api";
import { inputClass } from "./fields";

interface IconSolution {
  id: number;
  name: string;
  icon: string | null;
  hasGraphic: boolean;
}

interface IconProduct {
  slug: string;
  name: string;
  family: string;
  moduleLabel: string | null;
  icon: string | null;
  iconColor: string | null;
  image: string | null;
  match: number | null;
}

interface IconsData {
  solutions: IconSolution[];
  products: IconProduct[];
}

interface CopyResult {
  updated: { slug: string; from: "graphic" | "icon" }[];
  skipped: { slug: string; reason: string }[];
}

function what(s: IconSolution | undefined): string {
  if (!s) return "";
  if (s.hasGraphic) return "Its graphic";
  if (s.icon) return "Its icon";
  return "No graphic or icon in CriteriaIQ";
}

function CopyIconsDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: ["admin", "criteriaiq", "icons"],
    queryFn: () => api<IconsData>("/admin/criteriaiq/icons"),
    staleTime: 0,
  });
  // Choices the admin changed; the rest follow the suggested match.
  const [picked, setPicked] = useState<Record<string, number | null>>({});
  const copy = useMutation({
    mutationFn: (pairs: { productSlug: string; solutionId: number }[]) =>
      api<CopyResult>("/admin/criteriaiq/icons", { method: "POST", body: { pairs } }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["catalog"] }),
        qc.invalidateQueries({ queryKey: ["admin"] }),
      ]),
  });

  const choice = (p: IconProduct) => (p.slug in picked ? picked[p.slug]! : p.match);
  const solutions = new Map((data.data?.solutions ?? []).map((s) => [s.id, s]));
  const pairs = (data.data?.products ?? [])
    .map((p) => ({ productSlug: p.slug, solutionId: choice(p) }))
    .filter((x): x is { productSlug: string; solutionId: number } => x.solutionId !== null);
  const nameOf = (slug: string) => {
    const p = data.data?.products.find((x) => x.slug === slug);
    return p ? productTitle(p) : slug;
  };

  return (
    <Modal title="Copy icons from CriteriaIQ" onClose={onClose} wide>
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted">
          Each DemoIQ solution gets the picture of the CriteriaIQ solution next to it: its graphic when it has one,
          otherwise its icon. Pairs are suggested by name; change any, or choose “Leave as is”. Every change can be
          undone from the solution's history.
        </p>
        {data.isPending ? (
          <Spinner />
        ) : data.isError ? (
          <ErrorNote error={data.error} />
        ) : data.data.solutions.length === 0 ? (
          <p className="flex items-start gap-1.5 text-sm text-danger" role="alert">
            <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            CriteriaIQ sent no solutions. Check that CriteriaIQ has active solutions, and that its Demo Mode matches: API keys only see demo solutions while Demo Mode is on, and only real ones while it's off.
          </p>
        ) : copy.data ? (
          <div className="space-y-2 text-sm" role="status">
            <p className="flex items-center gap-1.5 text-success">
              <CheckCircle2 className="size-4" aria-hidden /> Copied {copy.data.updated.length}{" "}
              {copy.data.updated.length === 1 ? "icon" : "icons"}.
            </p>
            {copy.data.skipped.length > 0 && (
              <ul className="space-y-1">
                {copy.data.skipped.map((s) => (
                  <li key={s.slug} className="flex items-start gap-1.5 text-danger">
                    <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      {nameOf(s.slug)}: {s.reason}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <ul className="max-h-[55vh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {data.data.products.map((p) => {
              const id = `ciq-icon-${p.slug}`;
              const chosen = choice(p);
              const s = chosen === null ? undefined : solutions.get(chosen);
              return (
                <li key={p.slug} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                  <label htmlFor={id} className="flex min-w-0 items-center gap-2 text-sm">
                    <ContentIcon icon={p.icon} iconColor={p.iconColor} image={p.image} size="sm" fallback="product" />
                    <span className="min-w-0 truncate">{productTitle(p)}</span>
                  </label>
                  <div className="min-w-0">
                    <select
                      id={id}
                      value={chosen ?? ""}
                      onChange={(e) =>
                        setPicked((x) => ({ ...x, [p.slug]: e.target.value ? Number(e.target.value) : null }))
                      }
                      className={inputClass}
                    >
                      <option value="">Leave as is</option>
                      {data.data.solutions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                    {s && (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                        {!s.hasGraphic && s.icon && <ContentIcon icon={s.icon} iconColor={null} size="xs" />}
                        {what(s)}
                        {p.match === chosen && " · suggested by name"}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {copy.isError && <ErrorNote error={copy.error} />}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
        <Button type="button" onClick={onClose}>
          {copy.data ? "Close" : "Cancel"}
        </Button>
        {!copy.data && (
          <Button
            type="button"
            variant="primary"
            disabled={!data.data || !pairs.length || copy.isPending}
            onClick={() => copy.mutate(pairs)}
          >
            <ImageDown className="size-4" aria-hidden />
            {copy.isPending ? "Copying…" : `Copy ${pairs.length} ${pairs.length === 1 ? "icon" : "icons"}`}
          </Button>
        )}
      </div>
    </Modal>
  );
}

/** Admin → Integrations → CriteriaIQ: copy CriteriaIQ's solution pictures onto DemoIQ's solutions. */
export function CriteriaIqIcons({ ready }: { ready: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <Button type="button" size="sm" disabled={!ready} onClick={() => setOpen(true)}>
        <ImageDown className="size-3.5" aria-hidden /> Copy icons from CriteriaIQ
      </Button>
      <span className="text-xs text-muted">
        {ready
          ? "Gives DemoIQ's solutions and components the same graphic or icon they have in CriteriaIQ."
          : "Save the CriteriaIQ URL and key first."}
      </span>
      {open && <CopyIconsDialog onClose={() => setOpen(false)} />}
    </div>
  );
}
