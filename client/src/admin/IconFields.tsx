import { ImageUp, Search, Trash2, X } from "lucide-react";
import { DynamicIcon, iconNames } from "lucide-react/dynamic";
import { useId, useMemo, useState } from "react";
import { ICON_COLORS, IMAGE_TYPES, MAX_IMAGE_BYTES } from "@shared/icons";
import { ContentIcon } from "../components/ContentIcon";
import { Button, cx } from "../components/ui";
import { inputClass } from "./fields";

const SHOWN = 60;

/** Picks a Lucide icon by searching its name, plus a colour from the palette or any custom colour. */
export function IconPicker({
  icon,
  color,
  onIcon,
  onColor,
}: {
  icon: string | null;
  color: string | null;
  onIcon: (name: string | null) => void;
  onColor: (color: string | null) => void;
}) {
  const id = useId();
  const [browsing, setBrowsing] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase().replace(/\s+/g, "-");
  const matches = useMemo(() => {
    if (!browsing) return [];
    const starts = iconNames.filter((n) => n.startsWith(q));
    const contains = q ? iconNames.filter((n) => !n.startsWith(q) && n.includes(q)) : [];
    return [...starts, ...contains];
  }, [browsing, q]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <ContentIcon icon={icon} iconColor={color} size="lg" fallback="product" />
        <div className="min-w-0 text-sm">
          <p className="font-medium">{icon ?? "No icon"}</p>
          <p className="text-xs text-muted">{color ? color : "Default colour"}</p>
        </div>
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => setBrowsing((b) => !b)}
            aria-expanded={browsing}
            aria-controls={`${id}-grid`}
          >
            <Search className="size-3.5" aria-hidden /> {browsing ? "Close" : "Choose icon"}
          </Button>
          {icon && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onIcon(null)}>
              <X className="size-3.5" aria-hidden /> Remove
            </Button>
          )}
        </div>
      </div>

      {browsing && (
        <div id={`${id}-grid`} className="space-y-2 rounded-lg border border-border p-3">
          <label className="block">
            <span className="sr-only">Search icons</span>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search icons, e.g. shield, cloud, user"
              className={inputClass}
            />
          </label>
          {matches.length === 0 ? (
            <p className="text-sm text-muted">No icons match “{query}”.</p>
          ) : (
            <>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1">
                {matches.slice(0, SHOWN).map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      title={name}
                      aria-label={name}
                      aria-pressed={name === icon}
                      onClick={() => {
                        onIcon(name);
                        setBrowsing(false);
                      }}
                      className={cx(
                        "flex size-11 items-center justify-center rounded-md border hover:bg-subtle focus-visible:outline-2 focus-visible:outline-primary",
                        name === icon ? "border-primary bg-primary/10" : "border-transparent",
                      )}
                      style={color ? { color } : undefined}
                    >
                      <DynamicIcon name={name} className="size-5" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">
                {matches.length > SHOWN
                  ? `Showing ${SHOWN} of ${matches.length}. Type more to narrow the list.`
                  : `${matches.length} icons`}
              </p>
            </>
          )}
        </div>
      )}

      <fieldset>
        <legend className="mb-1.5 text-xs text-muted">Icon colour</legend>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onColor(null)}
            aria-pressed={color === null}
            className={cx(
              "rounded-full border px-2.5 py-1 text-xs",
              color === null ? "border-primary bg-primary/10 text-primary" : "border-border text-muted hover:bg-subtle",
            )}
          >
            Default
          </button>
          {ICON_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              aria-label={`Colour ${c}`}
              aria-pressed={color === c}
              onClick={() => onColor(c)}
              className={cx("size-7 rounded-full border-2", color === c ? "border-text" : "border-transparent")}
              // Swatches show the colour itself; it can't be a Tailwind class.
              style={{ backgroundColor: c }}
            />
          ))}
          <label className="ml-1 flex items-center gap-1.5 text-xs text-muted">
            Custom
            <input
              type="color"
              value={color ?? "#2563eb"}
              onChange={(e) => onColor(e.target.value.toLowerCase())}
              className="h-7 w-9 cursor-pointer rounded border border-border bg-bg"
            />
          </label>
        </div>
      </fieldset>
    </div>
  );
}

function readAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the file"));
    reader.readAsDataURL(file);
  });
}

/** Uploads a small logo or graphic, kept as a data URI. It replaces the icon wherever both are set. */
export function ImageField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const id = useId();
  const [problem, setProblem] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type))
      return setProblem("Use a PNG, JPEG, WebP or SVG file.");
    if (file.size > MAX_IMAGE_BYTES)
      return setProblem(`That file is ${Math.ceil(file.size / 1024)} KB. The limit is ${MAX_IMAGE_BYTES / 1024} KB.`);
    try {
      onChange(await readAsDataUri(file));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {value ? (
          <img src={value} alt="Current image" className="size-12 rounded-xl border border-border object-contain" />
        ) : (
          <span className="flex size-12 items-center justify-center rounded-xl border border-dashed border-border text-muted">
            <ImageUp className="size-5" aria-hidden />
          </span>
        )}
        <label
          htmlFor={id}
          className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-subtle focus-within:outline-2 focus-within:outline-primary"
        >
          <ImageUp className="mr-1.5 inline size-3.5 align-[-2px]" aria-hidden />
          {value ? "Replace image" : "Upload image"}
          <input
            id={id}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            className="sr-only"
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {value && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
            <Trash2 className="size-3.5" aria-hidden /> Remove
          </Button>
        )}
      </div>
      {problem && (
        <p className="text-xs text-danger" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
