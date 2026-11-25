import {
  BarChart3,
  BookOpen,
  Boxes,
  CircleHelp,
  FileText,
  KeyRound,
  ListOrdered,
  type LucideIcon,
  MessageSquareWarning,
  Plug,
  ScrollText,
  Swords,
  Target,
  UserRound,
  Users,
} from "lucide-react";
import { useLocation, Link } from "wouter";
import type { ReactNode } from "react";
import { CONTENT_LABELS } from "@shared/admin-content";
import { CONTENT_TYPES, type ContentType } from "@shared/schema";
import { cx } from "../components/ui";
import { inputClass } from "./fields";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

const CONTENT_ICONS: Record<ContentType, LucideIcon> = {
  product: Boxes,
  step: ListOrdered,
  discovery: CircleHelp,
  objection: MessageSquareWarning,
  competitor: Swords,
  kb: BookOpen,
  persona: UserRound,
  pain: Target,
};

const SECTIONS: { title: string; items: NavItem[] }[] = [
  { title: "Overview", items: [{ href: "/admin", label: "Usage", icon: BarChart3 }] },
  { title: "Content", items: CONTENT_TYPES.map((t) => ({ href: `/admin/content/${t}`, label: CONTENT_LABELS[t].many, icon: CONTENT_ICONS[t] })) },
  {
    title: "Settings",
    items: [
      { href: "/admin/users", label: "Users", icon: Users },
      { href: "/admin/sign-in", label: "Sign-in", icon: KeyRound },
      { href: "/admin/integrations", label: "Integrations", icon: Plug },
      { href: "/admin/docs", label: "Documentation sources", icon: FileText },
      { href: "/admin/audit", label: "Audit log", icon: ScrollText },
    ],
  },
];

const isActive = (href: string, location: string) =>
  href === "/admin" ? location === "/admin" || location === "/admin/" : location === href || location.startsWith(`${href}/`);

export function AdminLayout({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const current = SECTIONS.flatMap((s) => s.items).find((i) => isActive(i.href, location));
  return (
    <div className="grid gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:px-8">
      {/* Phones and tablets: one compact picker instead of a sidebar. */}
      <label className="lg:hidden">
        <span className="sr-only">Admin section</span>
        <select value={current?.href ?? ""} onChange={(e) => navigate(e.target.value)} className={inputClass}>
          {SECTIONS.map((s) => (
            <optgroup key={s.title} label={s.title}>
              {s.items.map((i) => (
                <option key={i.href} value={i.href}>
                  {i.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <nav aria-label="Admin" className="hidden space-y-5 lg:block">
        {SECTIONS.map((s) => (
          <div key={s.title}>
            <p className="mb-1.5 px-2 text-xs font-semibold tracking-wide text-muted uppercase">{s.title}</p>
            <ul className="space-y-0.5">
              {s.items.map((i) => {
                const active = isActive(i.href, location);
                return (
                  <li key={i.href}>
                    <Link
                      href={i.href}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm",
                        active ? "bg-subtle font-medium text-text" : "text-muted hover:bg-subtle/60 hover:text-text",
                      )}
                    >
                      <i.icon className={cx("size-4 shrink-0", active && "text-primary")} aria-hidden />
                      {i.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <main className="min-w-0">{children}</main>
    </div>
  );
}
