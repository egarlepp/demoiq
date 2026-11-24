import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import type { Me } from "../lib/api";
import { ThemeSwitch } from "./ThemeSwitch";
import { cx } from "./ui";

export function Logo() {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-lg font-semibold tracking-tight">
        Demo<span className="text-primary">IQ</span>
      </span>
      <span className="font-mono text-[10px] leading-none text-muted" aria-label={`version ${__APP_VERSION__}`}>
        v{__APP_VERSION__}
      </span>
    </span>
  );
}

const NAV = [
  { href: "/", label: "Demos" },
  { href: "/library", label: "Library" },
];

export function AppShell({ me, onSignOut, children }: { me: Me; onSignOut: () => void; children: ReactNode }) {
  const [location] = useLocation();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link href="/" className="rounded focus-visible:outline-2 focus-visible:outline-primary">
              <Logo />
            </Link>
            <nav className="flex gap-1" aria-label="Main">
              {[...NAV, ...(me.role === "admin" ? [{ href: "/admin", label: "Admin" }] : [])].map((n) => {
                const active = n.href === "/" ? location === "/" || location.startsWith("/demo") : location.startsWith(n.href);
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "rounded-md px-3 py-1.5 text-sm",
                      active ? "bg-subtle font-medium text-text" : "text-muted hover:text-text",
                    )}
                  >
                    {n.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <ThemeSwitch />
            <span className="hidden text-sm text-muted sm:inline">
              {me.displayName} · <span className="capitalize">{me.role === "se" ? "SE" : me.role}</span>
            </span>
            <button onClick={onSignOut} className="rounded-md p-1.5 text-muted hover:bg-subtle hover:text-text" title="Sign out">
              <LogOut className="size-4" aria-hidden />
              <span className="sr-only">Sign out</span>
            </button>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
