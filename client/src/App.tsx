import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Route, Switch } from "wouter";
import { api, type Me } from "./lib/api";
import { applyTheme, readStoredTheme, storeTheme, type ThemeChoice } from "./lib/theme";
import { LibraryPage } from "./pages/LibraryPage";
import { LoginPage } from "./pages/LoginPage";

const THEME_LABELS: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };

function ThemeSwitch() {
  const [choice, setChoice] = useState<ThemeChoice>(readStoredTheme);
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      Theme
      <select
        className="rounded-md border border-border bg-surface px-2 py-1 text-text"
        value={choice}
        onChange={(e) => {
          const next = e.target.value as ThemeChoice;
          setChoice(next);
          storeTheme(next);
          applyTheme(next);
        }}
      >
        {(Object.keys(THEME_LABELS) as ThemeChoice[]).map((k) => (
          <option key={k} value={k}>
            {THEME_LABELS[k]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me | null>("/auth/me") });

  if (me.isPending) {
    return <p className="p-6 text-muted">Loading…</p>;
  }
  if (me.isError) {
    return <p className="p-6 text-danger">Could not reach DemoIQ: {me.error.message}</p>;
  }
  if (!me.data) {
    return (
      <div className="min-h-screen">
        <div className="flex justify-end p-4">
          <ThemeSwitch />
        </div>
        <LoginPage onSignedIn={() => queryClient.invalidateQueries({ queryKey: ["me"] })} />
      </div>
    );
  }

  const signOut = async () => {
    await api("/auth/logout", { method: "POST" });
    queryClient.clear();
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 sm:px-6">
        <span className="text-lg font-semibold tracking-tight">
          Demo<span className="text-primary">IQ</span>
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <ThemeSwitch />
          <span className="text-sm text-muted">
            {me.data.displayName} · {me.data.role}
          </span>
          <button className="rounded-md border border-border px-3 py-1 text-sm hover:bg-bg" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        <Switch>
          <Route path="/" component={LibraryPage} />
          <Route>
            <p className="text-muted">Page not found.</p>
          </Route>
        </Switch>
      </main>
    </div>
  );
}
