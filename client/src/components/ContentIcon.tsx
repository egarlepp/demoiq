import { DynamicIcon, iconNames, type IconName } from "lucide-react/dynamic";
import { Package } from "lucide-react";
import { cx } from "./ui";

const KNOWN = new Set<string>(iconNames);

export function isIconName(name: string | null | undefined): name is IconName {
  return Boolean(name && KNOWN.has(name));
}

const SIZES = { xs: "size-5 rounded", sm: "size-7 rounded-md", md: "size-9 rounded-lg", lg: "size-12 rounded-xl" } as const;
const GLYPH = { xs: "size-3.5", sm: "size-4", md: "size-5", lg: "size-6" } as const;

/**
 * A product's or step's icon: its uploaded image if it has one, else its Lucide icon on a tint of
 * its colour, else `fallback` (or nothing). Decorative: the name next to it carries the meaning.
 */
export function ContentIcon({
  icon,
  iconColor,
  image,
  size = "sm",
  fallback = "none",
  className,
}: {
  icon: string | null | undefined;
  iconColor: string | null | undefined;
  image?: string | null;
  size?: keyof typeof SIZES;
  fallback?: "none" | "product";
  className?: string;
}) {
  if (image) {
    return <img src={image} alt="" aria-hidden className={cx(SIZES[size], "shrink-0 object-contain", className)} />;
  }
  if (!isIconName(icon) && fallback === "none") return null;
  const color = iconColor ?? undefined;
  return (
    <span
      aria-hidden
      className={cx(SIZES[size], "inline-flex shrink-0 items-center justify-center", !color && "bg-subtle text-muted", className)}
      // The colour is admin-chosen data, so it can't be a Tailwind class; a 15% tint behind it reads in light and dark mode.
      style={color ? { color, backgroundColor: `${color}26` } : undefined}
    >
      {isIconName(icon) ? <DynamicIcon name={icon} className={GLYPH[size]} /> : <Package className={GLYPH[size]} />}
    </span>
  );
}
