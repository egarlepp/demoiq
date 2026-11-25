import { ArrowDown, ArrowLeft, ArrowUp, History, Plus, Search } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { CONTENT_LABELS } from "@shared/admin-content";
import type { ContentType } from "@shared/schema";
import { Modal } from "../components/Modal";
import { Button, Card, Chip, ErrorNote, Spinner, cx } from "../components/ui";
import { api, ApiError } from "../lib/api";
import { useContentList, useContentMutation, useContentVersions, type ContentItem, type ContentStatus } from "./adminApi";
import { ContentIcon } from "../components/ContentIcon";
import { ProductSelect, toProductOptions, type ProductOption } from "../components/ProductSelect";
import { CREATE_ONLY, TYPE_SPECS, changedFields, formValues, itemKey, itemTitle, type FieldSpec } from "./contentSpec";
import { Field, ObjectListEditor, StringListEditor, TextInput, Toggle, inputClass } from "./fields";
import { IconPicker, ImageField } from "./IconFields";
import { formatDate, relativeDays } from "./format";

const STATUS_STYLE: Record<ContentStatus, string> = {
  published: "border-success/40 bg-success/10 text-success",
  draft: "border-warn/40 bg-warn/10 text-warn",
  retired: "border-border bg-subtle text-muted",
};

export function StatusBadge({ status }: { status: ContentStatus }) {
  return <span className={cx("rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize", STATUS_STYLE[status])}>{status}</span>;
}

const STALE_REVIEW_DAYS = 180;

/** Lower-cases a label for use mid-sentence, keeping the product name "Rescue Me" intact. */
const midSentence = (label: string) => (label.startsWith("Rescue Me") ? label : label.toLowerCase());

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/** Drops blank rows the editor added but never filled, so they don't fail validation. */
function cleanValues(type: ContentType, values: Record<string, unknown>): Record<string, unknown> {
  const out = { ...values };
  for (const f of TYPE_SPECS[type].fields) {
    const v = out[f.name];
    if (f.kind === "strings" && Array.isArray(v)) out[f.name] = (v as string[]).map((s) => s.trim()).filter(Boolean);
    if (f.kind === "objects" && Array.isArray(v)) {
      out[f.name] = (v as Record<string, string>[]).filter((row) =>
        f.fields.some((sf) => sf.kind !== "select" && String(row[sf.name] ?? "").trim() !== ""),
      );
    }
    if (f.kind === "number") out[f.name] = Number(v);
  }
  return out;
}

interface ValidationDetail {
  path: string;
  message: string;
}

/** Splits an API validation error into per-field messages plus anything left over. */
function fieldErrors(err: unknown, type: ContentType): { byField: Record<string, string>; rest: string | null } {
  if (!(err instanceof ApiError)) return { byField: {}, rest: err instanceof Error ? err.message : String(err) };
  const details = err.details as ValidationDetail[] | undefined;
  if (!Array.isArray(details)) return { byField: {}, rest: err.message };
  const names = new Set(TYPE_SPECS[type].fields.map((f) => f.name));
  const byField: Record<string, string> = {};
  const rest: string[] = [];
  for (const d of details) {
    const [first, ...more] = d.path.split(".");
    if (first && names.has(first)) byField[first] ??= more.length ? `Item ${Number(more[0]) + 1}: ${d.message}` : d.message;
    else rest.push(d.path ? `${d.path}: ${d.message}` : d.message);
  }
  return { byField, rest: rest.length ? rest.join("; ") : null };
}

function FieldInput({
  spec,
  value,
  onChange,
  values,
  setField,
  disabled,
  products,
  suggestions,
  error,
}: {
  spec: FieldSpec;
  value: unknown;
  onChange: (v: unknown) => void;
  /** All form values and a setter, for fields that edit more than one value (an icon and its colour). */
  values: Record<string, unknown>;
  setField: (name: string, v: unknown) => void;
  disabled: boolean;
  products: ProductOption[];
  suggestions: string[];
  error?: string;
}) {
  const id = useId();
  const listId = `${id}-list`;
  let control;
  switch (spec.kind) {
    case "text":
      control = (
        <>
          <TextInput id={id} value={String(value ?? "")} onChange={onChange} list={spec.suggestFrom ? listId : undefined} aria-invalid={Boolean(error)} />
          {spec.suggestFrom && (
            <datalist id={listId}>
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </>
      );
      break;
    case "slug":
      control = <TextInput id={id} value={String(value ?? "")} onChange={(v) => onChange(v.toLowerCase())} disabled={disabled} aria-invalid={Boolean(error)} />;
      break;
    case "textarea":
      control = <TextInput id={id} multiline rows={spec.rows ?? 3} value={String(value ?? "")} onChange={onChange} aria-invalid={Boolean(error)} />;
      break;
    case "number":
      control = (
        <input
          id={id}
          type="number"
          min={spec.min}
          max={spec.max}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          className={cx(inputClass, "max-w-32")}
        />
      );
      break;
    case "select":
      control = (
        <select id={id} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} className={cx(inputClass, "max-w-sm")}>
          {spec.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case "bool":
      return <Toggle id={id} checked={Boolean(value)} onChange={onChange} label={spec.label} />;
    case "strings":
      control = <StringListEditor value={(value as string[]) ?? []} onChange={onChange} itemLabel={spec.itemLabel} multiline={spec.multiline} />;
      break;
    case "objects":
      control = (
        <ObjectListEditor value={(value as Record<string, string>[]) ?? []} onChange={onChange} itemLabel={spec.itemLabel} fields={spec.fields} blank={spec.blank} />
      );
      break;
    case "products": {
      const selected = new Set((value as string[]) ?? []);
      control = (
        <div className="flex flex-wrap gap-2">
          {products.map((p) => (
            <Chip
              key={p.slug}
              selected={selected.has(p.slug)}
              onClick={() => onChange(selected.has(p.slug) ? [...selected].filter((s) => s !== p.slug) : [...selected, p.slug])}
            >
              <span className="inline-flex items-center gap-1.5">
                <ContentIcon icon={p.icon} iconColor={p.iconColor} image={p.image} size="xs" />
                {p.name}
              </span>
            </Chip>
          ))}
        </div>
      );
      break;
    }
    case "icon": {
      const str = (v: unknown) => (typeof v === "string" && v ? v : null);
      control = (
        <IconPicker
          icon={str(value)}
          color={str(values[spec.colorField])}
          onIcon={onChange}
          onColor={(c) => setField(spec.colorField, c)}
        />
      );
      break;
    }
    case "image":
      control = <ImageField value={typeof value === "string" && value ? value : null} onChange={onChange} />;
      break;
  }
  const groupKinds = new Set(["products", "strings", "objects", "icon", "image"]);
  return (
    <Field label={spec.label} hint={spec.hint} error={error} htmlFor={groupKinds.has(spec.kind) ? undefined : id}>
      {control}
    </Field>
  );
}

function HistoryPanel({ type, keyValue, onRestored }: { type: ContentType; keyValue: string; onRestored: () => void }) {
  const versions = useContentVersions(type, keyValue);
  const restore = useContentMutation(type, (version: number) =>
    api(`/admin/content/${type}/${encodeURIComponent(keyValue)}/versions/${version}/restore`, { method: "POST" }),
  );
  if (versions.isPending) return <Spinner label="Loading history…" />;
  if (versions.isError) return <ErrorNote error={versions.error} />;
  if (!versions.data.length) return <p className="text-sm text-muted">No changes yet. The starter version is kept when this item is first edited.</p>;
  return (
    <div className="space-y-3">
      {restore.isError && <ErrorNote error={restore.error} />}
      <ol className="divide-y divide-border rounded-lg border border-border">
        {versions.data.map((v, i) => {
          const changed = changedFields(type, v.snapshot, versions.data[i + 1]?.snapshot);
          return (
            <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
              <div className="min-w-0 space-y-0.5">
                <p>
                  <span className="font-medium">Version {v.version}</span> {v.action !== "original" && <span className="text-muted">· {v.action}</span>}
                  {i === 0 && <span className="ml-2 text-xs text-muted">(current)</span>}
                </p>
                <p className="text-xs text-muted">
                  {v.action === "original" ? "Starter content, before the first edit" : `${formatDate(v.at)} by ${v.actorEmail ?? "a deleted user"}`}
                </p>
                {changed.length > 0 && <p className="text-xs text-muted">Changed: {changed.join(", ")}</p>}
              </div>
              {i > 0 && (
                <Button
                  size="sm"
                  disabled={restore.isPending}
                  onClick={() => restore.mutate(v.version, { onSuccess: onRestored })}
                  title="Copies this version's content back. Publish state stays as it is."
                >
                  <History className="size-3.5" aria-hidden /> Restore
                </Button>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ContentEditor({
  type,
  item,
  product,
  products,
  list,
  prefill,
  onSaved,
  onBack,
  onDirtyChange,
}: {
  type: ContentType;
  item: ContentItem | null;
  product: string | undefined;
  products: ProductOption[];
  list: ContentItem[];
  prefill: Record<string, unknown>;
  onSaved: (key: string) => void;
  onBack: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const spec = TYPE_SPECS[type];
  const isNew = item === null;
  const initial = useMemo(
    () => (item ? formValues(type, item) : { ...structuredClone(spec.blank), ...prefill, ...(spec.scoped ? { productSlug: product } : {}) }),
    // The editor is remounted (by key) whenever the item or its saved version changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [values, setValues] = useState<Record<string, unknown>>(initial);
  const [slugTouched, setSlugTouched] = useState(!isNew);
  const [tab, setTab] = useState<"edit" | "history">("edit");
  const [errors, setErrors] = useState<{ byField: Record<string, string>; rest: string | null }>({ byField: {}, rest: null });
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const key = item ? itemKey(type, item) : null;
  const slugField = spec.fields.find((f) => f.kind === "slug");

  const setField = (name: string, v: unknown) => {
    setValues((prev) => {
      const next = { ...prev, [name]: v };
      if (slugField && !slugTouched && name === spec.titleField && typeof v === "string") next[slugField.name] = slugify(v);
      return next;
    });
    if (slugField && name === slugField.name) setSlugTouched(true);
  };

  const save = useContentMutation(type, (status?: ContentStatus) => {
    const body = { ...cleanValues(type, values), ...(status ? { status } : {}) };
    return isNew
      ? api<ContentItem>(`/admin/content/${type}`, { method: "POST", body })
      : api<ContentItem>(`/admin/content/${type}/${encodeURIComponent(key!)}`, { method: "PUT", body });
  });
  const setStatus = useContentMutation(type, (status: ContentStatus) =>
    api<ContentItem>(`/admin/content/${type}/${encodeURIComponent(key!)}/status`, { method: "POST", body: { status } }),
  );
  const reviewed = useContentMutation(type, () => api<ContentItem>(`/admin/content/${type}/${encodeURIComponent(key!)}/reviewed`, { method: "POST" }));

  const submit = (status?: ContentStatus) => {
    setErrors({ byField: {}, rest: null });
    save.mutate(status, {
      onSuccess: (saved) => {
        onDirtyChange(false);
        onSaved(itemKey(type, saved as ContentItem));
      },
      onError: (err) => setErrors(fieldErrors(err, type)),
    });
  };

  const busy = save.isPending || setStatus.isPending || reviewed.isPending;
  const suggestionsFor = (name: string) => [...new Set(list.map((i) => i[name]).filter((v): v is string => typeof v === "string" && v !== ""))].sort();
  const reviewAge = item?.reviewedAt ? relativeDays(item.reviewedAt) : null;
  const statusError = setStatus.error ?? reviewed.error;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-muted hover:text-text lg:hidden">
          <ArrowLeft className="size-4" aria-hidden /> Back to list
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold break-words">{isNew ? `New ${midSentence(CONTENT_LABELS[type].one)}` : itemTitle(type, item)}</h2>
            {item && (
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <StatusBadge status={item.status} />
                <span>Updated {formatDate(item.updatedAt)}</span>
                <span className={cx(reviewAge === null || reviewAge > STALE_REVIEW_DAYS ? "text-warn" : undefined)}>
                  {reviewAge === null ? "Never reviewed" : `Reviewed ${formatDate(item.reviewedAt!)}`}
                </span>
              </p>
            )}
          </div>
          {item && (
            <div className="flex flex-wrap gap-2">
              {item.status !== "published" && (
                <Button size="sm" disabled={busy || dirty} title={dirty ? "Save your changes first" : undefined} onClick={() => setStatus.mutate("published")}>
                  Publish
                </Button>
              )}
              {item.status === "published" && (
                <Button size="sm" disabled={busy || dirty} onClick={() => setStatus.mutate("draft")} title={dirty ? "Save your changes first" : "Hide from presenters; admins still see it"}>
                  Unpublish
                </Button>
              )}
              {item.status !== "retired" && (
                <Button size="sm" variant="danger" disabled={busy || dirty} onClick={() => setStatus.mutate("retired")} title={dirty ? "Save your changes first" : "Hide from everyone; history is kept"}>
                  Retire
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={busy || dirty} onClick={() => reviewed.mutate(undefined)} title={dirty ? "Save your changes first" : "Stamp today's date as last reviewed"}>
                Mark reviewed
              </Button>
            </div>
          )}
        </div>
        {statusError && <ErrorNote error={statusError} />}
      </div>

      {!isNew && (
        <div role="tablist" aria-label="Editor" className="flex gap-1 border-b border-border">
          {(["edit", "history"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cx("-mb-px border-b-2 px-3 py-2 text-sm capitalize", tab === t ? "border-primary font-medium text-text" : "border-transparent text-muted hover:text-text")}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {tab === "history" && key ? (
        <HistoryPanel type={type} keyValue={key} onRestored={() => setTab("edit")} />
      ) : (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {spec.fields.map((f) => (
            <FieldInput
              key={f.name}
              spec={f}
              value={values[f.name]}
              onChange={(v) => setField(f.name, v)}
              values={values}
              setField={setField}
              disabled={!isNew && CREATE_ONLY.has(f.name)}
              products={products}
              suggestions={f.kind === "text" && f.suggestFrom ? suggestionsFor(f.name) : []}
              error={errors.byField[f.name]}
            />
          ))}
          {errors.rest && <p className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm text-danger" role="alert">{errors.rest}</p>}
          <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-2 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:-mx-5 sm:px-5">
            {isNew ? (
              <>
                <Button type="button" variant="primary" disabled={busy} onClick={() => submit("published")}>
                  Save and publish
                </Button>
                <Button type="submit" disabled={busy}>
                  Save as draft
                </Button>
              </>
            ) : (
              <Button type="submit" variant="primary" disabled={busy || !dirty}>
                {save.isPending ? "Saving…" : "Save changes"}
              </Button>
            )}
            {dirty && <span className="text-xs text-warn">Unsaved changes</span>}
            {!isNew && item?.status === "published" && dirty && <span className="text-xs text-muted">Presenters see changes as soon as you save.</span>}
          </div>
        </form>
      )}
    </div>
  );
}

export function ContentAdmin({ type, selectedKey }: { type: ContentType; selectedKey: string | null }) {
  const spec = TYPE_SPECS[type];
  const labels = CONTENT_LABELS[type];
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const productsQuery = useContentList("product");
  const products = useMemo(() => toProductOptions(productsQuery.data), [productsQuery.data]);
  const product = spec.scoped ? (search.get("product") ?? products[0]?.slug) : undefined;
  const list = useContentList(type, product, !spec.scoped || Boolean(product));

  const [statusFilter, setStatusFilter] = useState<ContentStatus | "all">("all");
  const [productFilter, setProductFilter] = useState("");
  const [query, setQuery] = useState("");
  const [dirty, setDirty] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const hrefFor = (key: string | null, nextProduct = product) =>
    `/admin/content/${type}${key ? `/${encodeURIComponent(key)}` : ""}${nextProduct && spec.scoped ? `?product=${nextProduct}` : ""}`;
  const go = (href: string) => (dirty ? setPendingHref(href) : navigate(href));

  const items = list.data ?? [];
  const q = query.trim().toLowerCase();
  const visible = items.filter(
    (i) =>
      (statusFilter === "all" || i.status === statusFilter) &&
      (!productFilter || (Array.isArray(i.productSlugs) && ((i.productSlugs as string[]).length === 0 || (i.productSlugs as string[]).includes(productFilter)))) &&
      (!q || itemTitle(type, i).toLowerCase().includes(q)),
  );
  const canReorder = spec.orderable && statusFilter === "all" && !q && !productFilter;
  const reorder = useContentMutation(type, (ids: string[]) =>
    api(`/admin/content/${type}/reorder`, { method: "POST", body: { ids, ...(spec.scoped ? { productSlug: product } : {}) } }),
  );
  const move = (index: number, to: number) => {
    const ids = items.map((i) => itemKey(type, i));
    const [id] = ids.splice(index, 1);
    ids.splice(to, 0, id!);
    reorder.mutate(ids);
  };

  const isNew = selectedKey === "new";
  const selected = isNew ? null : (items.find((i) => itemKey(type, i) === selectedKey) ?? null);
  const showEditor = isNew || selected !== null;
  const prefill = useMemo(() => (type === "kb" && search.get("question") ? { question: search.get("question") } : {}), [type, search.get("question")]);
  const hasProductSlugs = spec.fields.some((f) => f.kind === "products");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{labels.many}</h1>
          <p className="text-sm text-muted">{spec.where}</p>
        </div>
        <Button variant="primary" onClick={() => go(hrefFor("new"))} disabled={spec.scoped && !product}>
          <Plus className="size-4" aria-hidden /> New {midSentence(labels.one)}
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className={cx("flex min-h-0 flex-col", showEditor && "hidden lg:flex")}>
          <div className="space-y-2 border-b border-border p-3">
            {spec.scoped && (
              <ProductSelect label="Solution" value={product ?? ""} onChange={(slug) => go(hrefFor(null, slug))} products={products} />
            )}
            {hasProductSlugs && (
              <ProductSelect label="Filter by solution" value={productFilter} onChange={setProductFilter} products={products} allLabel="All solutions" />
            )}
            <div className="flex gap-2">
              <label className="relative block min-w-0 flex-1">
                <span className="sr-only">Search {midSentence(labels.many)}</span>
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className={cx(inputClass, "pl-8")} />
              </label>
              <label>
                <span className="sr-only">Status</span>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as ContentStatus | "all")} className={cx(inputClass, "w-auto")}>
                  <option value="all">All</option>
                  <option value="published">Published</option>
                  <option value="draft">Drafts</option>
                  <option value="retired">Retired</option>
                </select>
              </label>
            </div>
            {spec.orderable && !canReorder && items.length > 1 && <p className="text-xs text-muted">Clear search and filters to change the order.</p>}
          </div>
          {list.isPending || productsQuery.isPending ? (
            <Spinner />
          ) : list.isError ? (
            <div className="p-3">
              <ErrorNote error={list.error} />
            </div>
          ) : visible.length === 0 ? (
            <p className="p-4 text-sm text-muted">{items.length ? "Nothing matches." : `No ${midSentence(labels.many)} yet.`}</p>
          ) : (
            <ul className="max-h-[65vh] overflow-y-auto" aria-label={labels.many}>
              {visible.map((i) => {
                const k = itemKey(type, i);
                const index = items.indexOf(i);
                const active = k === selectedKey;
                return (
                  <li key={k} className={cx("flex items-start gap-1 border-b border-border last:border-b-0", active && "bg-subtle")}>
                    <Link
                      href={hrefFor(k)}
                      onClick={(e) => {
                        if (dirty) {
                          e.preventDefault();
                          setPendingHref(hrefFor(k));
                        }
                      }}
                      aria-current={active ? "true" : undefined}
                      className="min-w-0 flex-1 px-3 py-2.5 text-sm hover:bg-subtle/60"
                    >
                      <span className="flex items-start gap-2">
                        {(type === "product" || type === "step") && (
                          <ContentIcon
                            icon={typeof i.icon === "string" ? i.icon : null}
                            iconColor={typeof i.iconColor === "string" ? i.iconColor : null}
                            image={typeof i.image === "string" ? i.image : null}
                            size="xs"
                            fallback={type === "product" ? "product" : "none"}
                          />
                        )}
                        <span className="line-clamp-2 min-w-0 break-words">
                          {spec.orderable && <span className="mr-1.5 text-xs text-muted tabular-nums">{index + 1}.</span>}
                          {itemTitle(type, i)}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center gap-2 text-xs text-muted">
                        {i.status !== "published" && <StatusBadge status={i.status} />}
                        {type === "step" && <span>{String(i.durationMinutes)} min</span>}
                        {type === "product" && <span>{String(i.family)}</span>}
                        {type === "persona" && <span>{String(i.groupLabel)}</span>}
                      </span>
                    </Link>
                    {canReorder && (
                      <span className="flex shrink-0 flex-col py-1 pr-1">
                        <button
                          type="button"
                          className="rounded p-1 text-muted hover:bg-subtle hover:text-text disabled:opacity-30"
                          disabled={index === 0 || reorder.isPending}
                          onClick={() => move(index, index - 1)}
                          aria-label={`Move "${itemTitle(type, i)}" up`}
                        >
                          <ArrowUp className="size-3.5" aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="rounded p-1 text-muted hover:bg-subtle hover:text-text disabled:opacity-30"
                          disabled={index === items.length - 1 || reorder.isPending}
                          onClick={() => move(index, index + 1)}
                          aria-label={`Move "${itemTitle(type, i)}" down`}
                        >
                          <ArrowDown className="size-3.5" aria-hidden />
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {reorder.isError && (
            <div className="p-3">
              <ErrorNote error={reorder.error} />
            </div>
          )}
        </Card>

        <Card className={cx("p-4 sm:p-5", !showEditor && "hidden lg:block")}>
          {showEditor ? (
            <ContentEditor
              key={`${type}:${selectedKey}:${selected?.updatedAt ?? ""}:${selected?.status ?? ""}:${selected?.reviewedAt ?? ""}`}
              type={type}
              item={selected}
              product={product}
              products={products}
              list={items}
              prefill={prefill}
              onDirtyChange={setDirty}
              onSaved={(k) => navigate(hrefFor(k))}
              onBack={() => go(hrefFor(null))}
            />
          ) : selectedKey && !list.isPending ? (
            <p className="text-sm text-muted">This item isn't in the list. It may belong to another solution.</p>
          ) : (
            <p className="text-sm text-muted">Pick an item to edit, or create a new one.</p>
          )}
        </Card>
      </div>

      {pendingHref && (
        <Modal title="Discard unsaved changes?" onClose={() => setPendingHref(null)}>
          <div className="space-y-4 p-4">
            <p className="text-sm text-muted">You have changes that aren't saved. Leaving this item drops them.</p>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setPendingHref(null)}>Keep editing</Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDirty(false);
                  navigate(pendingHref);
                  setPendingHref(null);
                }}
              >
                Discard changes
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
