import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ContentIcon } from "./ContentIcon";
import { cx } from "./ui";

export interface ProductOption {
  slug: string;
  name: string;
  icon: string | null;
  iconColor: string | null;
  image: string | null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** Admin list rows and catalog products both carry these fields; this narrows either to an option. */
export function toProductOptions(rows: readonly Record<string, unknown>[] | undefined): ProductOption[] {
  return (rows ?? []).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    icon: str(p.icon),
    iconColor: str(p.iconColor),
    image: str(p.image),
  }));
}

/**
 * A product picker that shows each product's icon or image, which a native <select> can't.
 * Follows the WAI-ARIA select-only combobox pattern: arrow keys, Home/End, Enter and Escape.
 */
export function ProductSelect({
  value,
  onChange,
  products,
  allLabel,
  label,
  id,
  className,
}: {
  value: string;
  onChange: (slug: string) => void;
  products: ProductOption[];
  /** When set, an extra first option with value "" (e.g. "All products"). */
  allLabel?: string;
  /** Accessible name when there is no visible <label htmlFor={id}>. */
  label?: string;
  id?: string;
  className?: string;
}) {
  const autoId = useId();
  const buttonId = id ?? `${autoId}-button`;
  const listId = `${autoId}-list`;
  const options: (ProductOption | null)[] = allLabel === undefined ? products : [null, ...products];
  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => (o?.slug ?? "") === value),
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selectedIndex);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open)
      listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const openList = () => {
    setActive(selectedIndex);
    setOpen(true);
  };
  const choose = (i: number) => {
    const o = options[i];
    if (o === undefined) return;
    onChange(o?.slug ?? "");
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => (open ? setActive((a) => Math.min(last, a + 1)) : openList()),
      ArrowUp: () => (open ? setActive((a) => Math.max(0, a - 1)) : openList()),
      Home: () => open && setActive(0),
      End: () => open && setActive(last),
      Enter: () => (open ? choose(active) : openList()),
      " ": () => (open ? choose(active) : openList()),
      Escape: () => setOpen(false),
      Tab: () => open && choose(active),
    };
    const run = keys[e.key];
    if (!run) return;
    if (e.key !== "Tab") e.preventDefault();
    run();
  };

  const row = (o: ProductOption | null) =>
    o ? (
      <>
        <ContentIcon icon={o.icon} iconColor={o.iconColor} image={o.image} size="xs" fallback="product" />
        <span className="truncate">{o.name}</span>
      </>
    ) : (
      <span className="truncate">{allLabel}</span>
    );

  return (
    <div ref={rootRef} className={cx("relative", className)}>
      <button
        id={buttonId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={label}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        disabled={options.length === 0}
        className="flex w-full items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2 text-left text-sm text-text focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
      >
        {selected === undefined ? <span className="text-muted">No solutions</span> : row(selected)}
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted" aria-hidden />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-labelledby={buttonId}
          className="absolute z-30 mt-1 max-h-72 w-full min-w-56 overflow-auto rounded-lg border border-border bg-surface p-1 shadow-lg"
        >
          {options.map((o, i) => (
            <li
              key={o?.slug ?? ""}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === selectedIndex}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i)}
              className={cx(
                "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm",
                i === active && "bg-subtle",
              )}
            >
              {row(o)}
              {i === selectedIndex && <Check className="ml-auto size-4 shrink-0 text-primary" aria-hidden />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
