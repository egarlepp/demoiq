import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cx } from "../components/ui";

export const inputClass =
  "w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60";

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextInput({
  value,
  onChange,
  multiline,
  rows = 3,
  list,
  ...rest
}: {
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  rows?: number;
  list?: string;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}) {
  return multiline ? (
    <textarea {...rest} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} className={cx(inputClass, "resize-y leading-relaxed")} />
  ) : (
    <input {...rest} list={list} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} />
  );
}

function RowControls({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (to: number) => void; onRemove: () => void; label: string }) {
  const btn = "rounded-md p-1.5 text-muted hover:bg-subtle hover:text-text disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="flex shrink-0 items-start gap-0.5">
      <button type="button" className={btn} disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${label} ${index + 1} up`}>
        <ArrowUp className="size-4" aria-hidden />
      </button>
      <button type="button" className={btn} disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${label} ${index + 1} down`}>
        <ArrowDown className="size-4" aria-hidden />
      </button>
      <button type="button" className={cx(btn, "hover:text-danger")} onClick={onRemove} aria-label={`Remove ${label} ${index + 1}`}>
        <Trash2 className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** An ordered list of strings: talk track paragraphs, key points, keywords. */
export function StringListEditor({
  value,
  onChange,
  itemLabel,
  multiline,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  itemLabel: string;
  multiline?: boolean;
}) {
  return (
    <div className="space-y-2">
      {value.map((item, i) => (
        <div key={i} className="flex gap-2">
          <span className="w-5 shrink-0 pt-2 text-right text-xs text-muted tabular-nums">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <TextInput
              multiline={multiline}
              rows={2}
              value={item}
              aria-label={`${itemLabel} ${i + 1}`}
              onChange={(v) => onChange(value.map((x, j) => (j === i ? v : x)))}
            />
          </div>
          <RowControls
            index={i}
            count={value.length}
            label={itemLabel}
            onMove={(to) => onChange(moveItem(value, i, to))}
            onRemove={() => onChange(value.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, ""])} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <Plus className="size-4" aria-hidden /> Add {itemLabel.toLowerCase()}
      </button>
    </div>
  );
}

export interface SubField {
  name: string;
  label: string;
  kind: "text" | "textarea" | "select";
  options?: { value: string; label: string }[];
  placeholder?: string;
}

/** An ordered list of small records: discovery answers, "do" steps, competitor points. */
export function ObjectListEditor({
  value,
  onChange,
  itemLabel,
  fields,
  blank,
}: {
  value: Record<string, string>[];
  onChange: (v: Record<string, string>[]) => void;
  itemLabel: string;
  fields: SubField[];
  blank: Record<string, string>;
}) {
  const baseId = useId();
  return (
    <div className="space-y-3">
      {value.map((item, i) => (
        <div key={i} className="rounded-lg border border-border bg-subtle/40 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">
              {itemLabel} {i + 1}
            </span>
            <RowControls
              index={i}
              count={value.length}
              label={itemLabel}
              onMove={(to) => onChange(moveItem(value, i, to))}
              onRemove={() => onChange(value.filter((_, j) => j !== i))}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {fields.map((f) => {
              const id = `${baseId}-${i}-${f.name}`;
              const set = (v: string) => onChange(value.map((x, j) => (j === i ? { ...x, [f.name]: v } : x)));
              return (
                <div key={f.name} className={cx("space-y-1", f.kind === "textarea" && "sm:col-span-2")}>
                  <label htmlFor={id} className="block text-xs text-muted">
                    {f.label}
                  </label>
                  {f.kind === "select" ? (
                    <select id={id} value={item[f.name] ?? ""} onChange={(e) => set(e.target.value)} className={inputClass}>
                      {f.options!.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <TextInput id={id} multiline={f.kind === "textarea"} rows={2} value={item[f.name] ?? ""} placeholder={f.placeholder} onChange={set} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, { ...blank }])} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <Plus className="size-4" aria-hidden /> Add {itemLabel.toLowerCase()}
      </button>
    </div>
  );
}

export function Toggle({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string }) {
  return (
    <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 text-sm">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-[var(--primary)]" />
      {label}
    </label>
  );
}
