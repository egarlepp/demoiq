import { Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { applyTheme, readStoredTheme, storeTheme, type ThemeChoice } from "../lib/theme";
import { cx } from "./ui";

const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

export function ThemeSwitch() {
  const [choice, setChoice] = useState<ThemeChoice>(readStoredTheme);
  return (
    <div role="radiogroup" aria-label="Theme" className="flex rounded-lg border border-border bg-surface p-0.5">
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          role="radio"
          aria-checked={choice === value}
          title={label}
          onClick={() => {
            setChoice(value);
            storeTheme(value);
            applyTheme(value);
          }}
          className={cx(
            "rounded-md p-1.5 transition-colors",
            choice === value ? "bg-subtle text-text" : "text-muted hover:text-text",
          )}
        >
          <Icon className="size-4" aria-hidden />
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}
