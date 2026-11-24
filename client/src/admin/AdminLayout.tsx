import { useLocation, Link } from "wouter";
import type { ReactNode } from "react";
import { CONTENT_LABELS } from "@shared/admin-content";
import { CONTENT_TYPES } from "@shared/schema";
import { cx } from "../components/ui";
import { inputClass } from "./fields";

interface NavItem {
  href: string;
  label: string;
}

const SECTIONS: { title: string; items: NavItem[] }[] = [
  { title: "Overview", items: [{ href: "/admin", label: "Usage" }] },
  { title: "Content", items: CONTENT_TYPES.map((t) => ({ href: `/admin/content/${t}`, label: CONTENT_LABELS[t].many })) },
  {
    title: "Settings",
    items: [
      { href: "/admin/users", label: "Users" },
      { href: "/admin/sign-in", label: "Sign-in" },
      { href: "/admin/integrations", label: "Integrations" },
      { href: "/admin/docs", label: "Documentation sources" },
      { href: "/admin/audit", label: "Audit log" },
    ],
  },
];

const isActive = (href: string, location: string) =>
  href === "/admin" ? location === "/admin" || location === "/admin/" : location === href || location.startsWith(`${href}/`);

export function AdminLayout({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const current = SECTIONS.flatMap((s) => s.items).find((i) => isActive(i.href, location));
  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[12rem_minmax(0,1fr)]">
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
                      className={cx("block rounded-md px-2 py-1.5 text-sm", active ? "bg-subtle font-medium text-text" : "text-muted hover:bg-subtle/60 hover:text-text")}
                    >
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
