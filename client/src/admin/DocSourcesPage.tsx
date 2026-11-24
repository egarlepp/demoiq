import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, GitBranch, Globe, RefreshCw, Search } from "lucide-react";
import { Fragment, useId, useState, type FormEvent, type ReactNode } from "react";
import type { DocSearchHit, DocSourceBody, DocSourceView } from "@shared/doc-sources";
import type { DocSourceKind, DocSyncStatus } from "@shared/schema";
import { ContentIcon } from "../components/ContentIcon";
import { ProductSelect, toProductOptions } from "../components/ProductSelect";
import { Button, Card, Chip, ErrorNote, Spinner, cx } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { useContentList } from "./adminApi";
import { Field, TextInput, Toggle, inputClass } from "./fields";
import { formatDateTime } from "./format";

interface DocPageRow {
  id: string;
  path: string;
  url: string;
  title: string;
  fetchedAt: string;
}

const STATUS: Record<DocSyncStatus, { label: string; style: string }> = {
  never: { label: "Not synced", style: "border-border bg-subtle text-muted" },
  running: { label: "Syncing", style: "border-primary/40 bg-primary/10 text-primary" },
  ok: { label: "Synced", style: "border-success/40 bg-success/10 text-success" },
  partial: { label: "Synced with errors", style: "border-warn/40 bg-warn/10 text-warn" },
  error: { label: "Failed", style: "border-danger/40 bg-danger/10 text-danger" },
};

const INTERVALS = [
  { value: 0, label: "Only when I click Sync now" },
  { value: 6, label: "Every 6 hours" },
  { value: 12, label: "Every 12 hours" },
  { value: 24, label: "Daily" },
  { value: 168, label: "Weekly" },
];

const SOURCES_KEY = ["admin", "doc-sources"] as const;

function StatusBadge({ status }: { status: DocSyncStatus }) {
  const s = STATUS[status];
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", s.style)}>
      {status === "running" && <RefreshCw className="size-3 animate-spin" aria-hidden />}
      {s.label}
    </span>
  );
}

/** Search snippets mark matched words with ⟦ ⟧; this turns them into <mark>. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/⟦|⟧/);
  return (
    <>
      {parts.map((p, i) =>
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

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

interface FormState {
  kind: DocSourceKind;
  name: string;
  enabled: boolean;
  productSlugs: string[];
  location: string;
  branch: string;
  includePaths: string;
  excludePatterns: string;
  sitemapUrl: string;
  maxPages: string;
  syncIntervalHours: number;
  token: string;
  clearToken: boolean;
}

function blankForm(kind: DocSourceKind): FormState {
  return {
    kind,
    name: "",
    enabled: true,
    productSlugs: [],
    location: "",
    branch: "",
    includePaths: "",
    excludePatterns: "",
    sitemapUrl: "",
    maxPages: "2000",
    syncIntervalHours: 24,
    token: "",
    clearToken: false,
  };
}

function formFromView(v: DocSourceView): FormState {
  return {
    kind: v.kind,
    name: v.name,
    enabled: v.enabled,
    productSlugs: v.productSlugs,
    location: v.location,
    branch: v.branch,
    includePaths: v.includePaths.join("\n"),
    excludePatterns: v.excludePatterns.join("\n"),
    sitemapUrl: v.sitemapUrl,
    maxPages: String(v.maxPages),
    syncIntervalHours: v.syncIntervalHours,
    token: "",
    clearToken: false,
  };
}

function toBody(f: FormState): DocSourceBody {
  const common = {
    name: f.name,
    enabled: f.enabled,
    productSlugs: f.productSlugs,
    location: f.location,
    includePaths: lines(f.includePaths),
    excludePatterns: lines(f.excludePatterns),
    maxPages: Number(f.maxPages),
    syncIntervalHours: f.syncIntervalHours,
  };
  return f.kind === "github"
    ? { ...common, kind: "github", branch: f.branch, token: f.token, clearToken: f.clearToken }
    : { ...common, kind: "website", sitemapUrl: f.sitemapUrl };
}

/** Splits an API validation error into per-field messages plus anything left over. */
function fieldErrors(err: unknown): { byField: Record<string, string>; rest: string | null } {
  if (!err) return { byField: {}, rest: null };
  if (!(err instanceof ApiError) || !Array.isArray(err.details)) return { byField: {}, rest: err instanceof Error ? err.message : String(err) };
  const byField: Record<string, string> = {};
  for (const d of err.details as { path: string; message: string }[]) {
    const [first, index] = d.path.split(".");
    byField[first ?? ""] ??= index !== undefined ? `Line ${Number(index) + 1}: ${d.message}` : d.message;
  }
  return { byField, rest: null };
}

function SourceForm({ initial, existing, onDone }: { initial: FormState; existing: DocSourceView | null; onDone: () => void }) {
  const qc = useQueryClient();
  const products = useContentList("product");
  const [form, setForm] = useState(initial);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const github = form.kind === "github";

  const save = useMutation({
    mutationFn: () =>
      existing
        ? api<DocSourceView>(`/admin/docs/sources/${existing.id}`, { method: "PUT", body: toBody(form) })
        : api<DocSourceView>("/admin/docs/sources", { method: "POST", body: toBody(form) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: SOURCES_KEY });
      onDone();
    },
  });
  const errors = fieldErrors(save.error);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  const productList = toProductOptions(products.data);

  return (
    <Card className="p-4 sm:p-5">
      <form onSubmit={submit} className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            {github ? <GitBranch className="size-5 text-muted" aria-hidden /> : <Globe className="size-5 text-muted" aria-hidden />}
            {existing ? `Edit ${existing.name}` : github ? "Add a GitHub repository" : "Add a documentation website"}
          </h2>
          <Toggle id={id("enabled")} checked={form.enabled} onChange={(v) => set("enabled", v)} label="Turn on" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor={id("name")} error={errors.byField.name} hint="Shown with search results and AI citations.">
            <TextInput id={id("name")} value={form.name} onChange={(v) => set("name", v)} placeholder={github ? "Netwrix docs: Auditor 10.9" : "Solution help center"} />
          </Field>
          {github ? (
            <Field label="Repository" htmlFor={id("location")} error={errors.byField.location} hint="owner/repo or the github.com link.">
              <TextInput id={id("location")} value={form.location} onChange={(v) => set("location", v)} placeholder="netwrix/docs" />
            </Field>
          ) : (
            <Field label="Start page" htmlFor={id("location")} error={errors.byField.location} hint="The crawl starts here and, by default, stays in this folder.">
              <TextInput id={id("location")} value={form.location} onChange={(v) => set("location", v)} placeholder="https://docs.example.com/product/" />
            </Field>
          )}
        </div>

        {github ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Branch" htmlFor={id("branch")} error={errors.byField.branch} hint="Blank uses the repository's default branch.">
              <TextInput id={id("branch")} value={form.branch} onChange={(v) => set("branch", v)} placeholder="dev" />
            </Field>
            <Field
              label="Access token"
              htmlFor={id("token")}
              error={errors.byField.token}
              hint={
                existing?.tokenSet
                  ? "Saved and encrypted. Leave blank to keep it."
                  : "Only for private repositories, or to raise GitHub's rate limit. A fine-grained token with read access to contents is enough."
              }
            >
              <input
                id={id("token")}
                type="password"
                autoComplete="off"
                value={form.token}
                placeholder={existing?.tokenSet ? "••••••••" : "github_pat_…"}
                onChange={(e) => set("token", e.target.value)}
                className={inputClass}
                disabled={form.clearToken}
              />
              {existing?.tokenSet && <Toggle id={id("clear")} checked={form.clearToken} onChange={(v) => set("clearToken", v)} label="Remove the saved token" />}
            </Field>
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={github ? "Folders to copy" : "Stay within these addresses"}
            htmlFor={id("include")}
            error={errors.byField.includePaths}
            hint={
              github
                ? "One per line, like docs/auditor/10.9. Blank copies every markdown file in the repository, which is slow for large ones."
                : "One URL prefix per line. Blank stays within the start page's folder."
            }
          >
            <TextInput
              id={id("include")}
              multiline
              rows={4}
              value={form.includePaths}
              onChange={(v) => set("includePaths", v)}
              placeholder={github ? "docs/auditor/10.9\ndocs/kb/auditor" : "https://docs.example.com/product/"}
            />
          </Field>
          <Field
            label="Skip anything containing"
            htmlFor={id("exclude")}
            error={errors.byField.excludePatterns}
            hint="One per line. Matched anywhere in the path or URL."
          >
            <TextInput
              id={id("exclude")}
              multiline
              rows={4}
              value={form.excludePatterns}
              onChange={(v) => set("excludePatterns", v)}
              placeholder={github ? "/release-notes/\n/_partials/" : "/blog/\n/changelog"}
            />
          </Field>
        </div>

        <div className={cx("grid gap-4", github ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
          {!github && (
            <Field label="Sitemap" htmlFor={id("sitemap")} error={errors.byField.sitemapUrl} hint="Blank tries /sitemap.xml, then follows links.">
              <TextInput id={id("sitemap")} value={form.sitemapUrl} onChange={(v) => set("sitemapUrl", v)} placeholder="https://docs.example.com/sitemap.xml" />
            </Field>
          )}
          <Field label="Page limit" htmlFor={id("max")} error={errors.byField.maxPages} hint="A sync stops after this many pages.">
            <input id={id("max")} type="number" min={1} max={50000} value={form.maxPages} onChange={(e) => set("maxPages", e.target.value)} className={inputClass} />
          </Field>
          <Field label="Sync" htmlFor={id("interval")} error={errors.byField.syncIntervalHours}>
            <select id={id("interval")} value={form.syncIntervalHours} onChange={(e) => set("syncIntervalHours", Number(e.target.value))} className={inputClass}>
              {INTERVALS.some((i) => i.value === form.syncIntervalHours) ? null : <option value={form.syncIntervalHours}>Every {form.syncIntervalHours} hours</option>}
              {INTERVALS.map((i) => (
                <option key={i.value} value={i.value}>
                  {i.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Solutions</legend>
          <p className="text-xs text-muted">Rescue Me searches this source for the solutions picked here. Pick none if it covers every solution.</p>
          {products.isPending ? (
            <Spinner label="Loading solutions…" />
          ) : (
            <div className="flex flex-wrap gap-2">
              {productList.map((p) => (
                <Chip
                  key={p.slug}
                  selected={form.productSlugs.includes(p.slug)}
                  onClick={() =>
                    set("productSlugs", form.productSlugs.includes(p.slug) ? form.productSlugs.filter((s) => s !== p.slug) : [...form.productSlugs, p.slug])
                  }
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ContentIcon icon={p.icon} iconColor={p.iconColor} image={p.image} size="xs" />
                    {p.name}
                  </span>
                </Chip>
              ))}
            </div>
          )}
          {errors.byField.productSlugs && (
            <p className="text-xs text-danger" role="alert">
              {errors.byField.productSlugs}
            </p>
          )}
        </fieldset>

        {errors.rest && <ErrorNote error={new Error(errors.rest)} />}
        {!existing && form.enabled && <p className="text-xs text-muted">The first sync starts as soon as you save.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : existing ? "Save" : "Add source"}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function PagesList({ source }: { source: DocSourceView }) {
  const pages = useQuery({
    queryKey: [...SOURCES_KEY, source.id, "pages", source.lastSyncFinishedAt],
    queryFn: () => api<DocPageRow[]>(`/admin/docs/sources/${source.id}/pages?limit=100`),
  });
  if (pages.isPending) return <Spinner label="Loading pages…" />;
  if (pages.isError) return <ErrorNote error={pages.error} />;
  if (!pages.data.length) return <p className="text-sm text-muted">No pages yet.</p>;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted">
        {source.pageCount > pages.data.length ? `The ${pages.data.length} most recently fetched of ${source.pageCount} pages.` : `All ${pages.data.length} pages.`}
      </p>
      <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {pages.data.map((p) => (
          <li key={p.id} className="flex items-start gap-2 px-3 py-2 text-sm">
            <FileText className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
            <div className="min-w-0 flex-1">
              <a href={p.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                {p.title}
              </a>
              <p className="truncate text-xs text-muted" title={p.path}>
                {p.path}
              </p>
            </div>
            <span className="shrink-0 text-xs text-muted">{formatDateTime(p.fetchedAt)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function SourceCard({ source, onEdit }: { source: DocSourceView; onEdit: () => void }) {
  const qc = useQueryClient();
  const [showPages, setShowPages] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const running = source.lastSyncStatus === "running";
  const refresh = () => qc.invalidateQueries({ queryKey: SOURCES_KEY });
  const sync = useMutation({ mutationFn: () => api(`/admin/docs/sources/${source.id}/sync`, { method: "POST" }), onSettled: refresh });
  const remove = useMutation({ mutationFn: () => api(`/admin/docs/sources/${source.id}`, { method: "DELETE" }), onSuccess: refresh });
  const webLink = source.kind === "github" ? `https://github.com/${source.location}` : source.location;
  const stats = source.lastSyncStats;

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {source.kind === "github" ? <GitBranch className="size-4 text-muted" aria-label="GitHub repository" /> : <Globe className="size-4 text-muted" aria-label="Website" />}
            {source.name}
            <StatusBadge status={source.lastSyncStatus} />
            {!source.enabled && <span className="rounded-full border border-border bg-subtle px-2 py-0.5 text-[11px] font-medium text-muted">Off</span>}
          </h2>
          <a href={webLink} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-sm break-all text-muted hover:underline">
            {source.location}
            {source.kind === "github" && source.branch ? ` (${source.branch})` : ""}
            <ExternalLink className="size-3 shrink-0" aria-hidden />
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => sync.mutate()} disabled={running || sync.isPending}>
            <RefreshCw className={cx("size-3.5", running && "animate-spin")} aria-hidden /> {running ? "Syncing…" : "Sync now"}
          </Button>
          <Button size="sm" onClick={onEdit}>
            Edit
          </Button>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Pages">{source.pageCount.toLocaleString()}</Stat>
        <Stat label="Last sync">{source.lastSyncFinishedAt && !running ? formatDateTime(source.lastSyncFinishedAt) : running ? "In progress" : "Never"}</Stat>
        <Stat label="Next sync">{source.nextSyncAt ? formatDateTime(source.nextSyncAt) : source.syncIntervalHours === 0 ? "Manual" : "—"}</Stat>
        <Stat label="Solutions">{source.productSlugs.length ? source.productSlugs.join(", ") : "All"}</Stat>
      </dl>

      {source.lastSyncMessage && (
        <p
          className={cx(
            "mt-3 rounded-lg border p-3 text-sm break-words",
            source.lastSyncStatus === "error" ? "border-danger/40 bg-danger/10 text-danger" : source.lastSyncStatus === "partial" ? "border-warn/40 bg-warn/10" : "border-border bg-subtle/40 text-muted",
          )}
          role={source.lastSyncStatus === "error" ? "alert" : undefined}
        >
          {source.lastSyncMessage}
        </p>
      )}
      {stats.skipped ? <p className="mt-1 text-xs text-muted">{stats.skipped} files left out by the skip list.</p> : null}
      {sync.isError && <ErrorNote error={sync.error} />}
      {remove.isError && <ErrorNote error={remove.error} />}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <button type="button" className="text-sm text-primary hover:underline" aria-expanded={showPages} onClick={() => setShowPages((s) => !s)}>
          {showPages ? "Hide pages" : "Show pages"}
        </button>
        {confirmDelete ? (
          <span className="flex flex-wrap items-center gap-2 text-sm">
            Delete this source and its {source.pageCount.toLocaleString()} pages?
            <Button size="sm" variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending || running}>
              {remove.isPending ? "Deleting…" : "Delete"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep
            </Button>
          </span>
        ) : (
          <Button size="sm" variant="ghost" className="hover:text-danger" onClick={() => setConfirmDelete(true)} disabled={running} title={running ? "Wait for the sync to finish" : undefined}>
            Delete
          </Button>
        )}
      </div>
      {showPages && (
        <div className="mt-3">
          <PagesList source={source} />
        </div>
      )}
    </Card>
  );
}

function TestSearch() {
  const products = useContentList("product");
  const [q, setQ] = useState("");
  const [product, setProduct] = useState("");
  const [submitted, setSubmitted] = useState<{ q: string; product: string } | null>(null);
  const results = useQuery({
    queryKey: ["docs", "search", submitted],
    queryFn: () =>
      api<DocSearchHit[]>(`/docs/search?q=${encodeURIComponent(submitted!.q)}${submitted!.product ? `&product=${encodeURIComponent(submitted!.product)}` : ""}&limit=8`),
    enabled: Boolean(submitted?.q),
  });

  return (
    <Card className="p-4 sm:p-5">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(q.trim() ? { q: q.trim(), product } : null);
        }}
      >
        <label className="sr-only" htmlFor="doc-test-q">
          Search the synced documentation
        </label>
        <input id="doc-test-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try a question a customer might ask" className={cx(inputClass, "flex-1")} />
        <label className="sr-only" htmlFor="doc-test-product">
          Solution
        </label>
        <ProductSelect
          id="doc-test-product"
          value={product}
          onChange={setProduct}
          products={toProductOptions(products.data)}
          allLabel="Any solution"
          className="sm:w-56"
        />
        <Button type="submit">
          <Search className="size-4" aria-hidden /> Search
        </Button>
      </form>
      {submitted &&
        (results.isPending ? (
          <Spinner label="Searching…" />
        ) : results.isError ? (
          <ErrorNote error={results.error} />
        ) : results.data.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Nothing matched. Rescue Me would fall back to its knowledge base for this one.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {results.data.map((h) => (
              <li key={h.chunkId} className="text-sm">
                <a href={h.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                  {h.title}
                  {h.heading && h.heading !== h.title ? ` › ${h.heading}` : ""}
                </a>
                <p className="text-xs text-muted">{h.sourceName}</p>
                <p className="mt-0.5 text-muted">
                  <Snippet text={h.snippet} />
                </p>
              </li>
            ))}
          </ol>
        ))}
    </Card>
  );
}

type Editing = { mode: "new"; kind: DocSourceKind } | { mode: "edit"; id: string } | null;

export function DocSourcesPage() {
  const [editing, setEditing] = useState<Editing>(null);
  const sources = useQuery({
    queryKey: SOURCES_KEY,
    queryFn: () => api<DocSourceView[]>("/admin/docs/sources"),
    // Poll while a sync runs, so status and counts update by themselves.
    refetchInterval: (query) => (query.state.data?.some((s) => s.lastSyncStatus === "running") ? 3000 : false),
  });
  const editingSource = editing?.mode === "edit" ? sources.data?.find((s) => s.id === editing.id) : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Documentation sources</h1>
          <p className="max-w-2xl text-sm text-muted">
            GitHub repositories and documentation websites DemoIQ copies and keeps up to date, so Rescue Me can answer from the real docs and link to them.
          </p>
        </div>
        {!editing && (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setEditing({ mode: "new", kind: "github" })}>
              <GitBranch className="size-4" aria-hidden /> Add GitHub repository
            </Button>
            <Button onClick={() => setEditing({ mode: "new", kind: "website" })}>
              <Globe className="size-4" aria-hidden /> Add website
            </Button>
          </div>
        )}
      </div>

      {editing?.mode === "new" && <SourceForm key={`new-${editing.kind}`} initial={blankForm(editing.kind)} existing={null} onDone={() => setEditing(null)} />}
      {editingSource && <SourceForm key={editingSource.id} initial={formFromView(editingSource)} existing={editingSource} onDone={() => setEditing(null)} />}

      {sources.isPending ? (
        <Spinner />
      ) : sources.isError ? (
        <ErrorNote error={sources.error} />
      ) : sources.data.length === 0 ? (
        !editing && (
          <Card className="p-6 text-center text-sm text-muted">
            No sources yet. Start with a GitHub repository such as netwrix/docs, and list the solution folders to copy.
          </Card>
        )
      ) : (
        <>
          {sources.data
            .filter((s) => s.id !== editingSource?.id)
            .map((s) => (
              <SourceCard key={s.id} source={s} onEdit={() => setEditing({ mode: "edit", id: s.id })} />
            ))}
          <section aria-labelledby="doc-test-heading" className="space-y-2 pt-2">
            <h2 id="doc-test-heading" className="text-xs font-semibold tracking-wide text-muted uppercase">
              Try a search
            </h2>
            <TestSearch />
          </section>
        </>
      )}
    </div>
  );
}
