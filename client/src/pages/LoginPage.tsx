import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";

interface SsoStatus {
  providers: { provider: string; label: string; loginUrl: string }[];
}

/** "Sign in with Okta / Microsoft" buttons, shown only for providers an admin turned on. */
export function SsoButtons() {
  const status = useQuery({ queryKey: ["sso-status"], queryFn: () => api<SsoStatus>("/auth/sso/status"), retry: false });
  const providers = status.data?.providers ?? [];
  if (!providers.length) return null;
  return (
    <div className="space-y-2">
      {providers.map((p) => (
        // A full-page navigation: the identity provider's sign-in page can't load in an XHR.
        <a
          key={p.provider}
          href={p.loginUrl}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-3 py-2 font-medium text-primary-text hover:opacity-90"
        >
          <KeyRound className="size-4" aria-hidden /> Sign in with {p.label}
        </a>
      ))}
      <div className="flex items-center gap-3 py-1 text-xs text-muted" aria-hidden>
        <span className="h-px flex-1 bg-border" /> or use your DemoIQ password <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

export function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/login", { method: "POST", body: { email, password } });
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="mx-auto mt-16 w-full max-w-sm space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
      <h1 className="text-2xl font-semibold tracking-tight">
        Sign in to Demo<span className="text-primary">IQ</span>
      </h1>
      <SsoButtons />
      <label className="block text-sm">
        Email
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2"
        />
      </label>
      <label className="block text-sm">
        Password
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button disabled={busy} className="w-full rounded-md bg-primary px-3 py-2 font-medium text-primary-text disabled:opacity-60">
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
