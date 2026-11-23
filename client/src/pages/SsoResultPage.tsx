import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useSearch } from "wouter";
import { SSO_RESULT_MESSAGES, type SsoResultReason } from "@shared/sso";
import { api, ApiError } from "../lib/api";

interface PendingLink {
  provider: string;
  label: string;
  email: string;
}

function LinkAccountForm({ onSignedIn }: { onSignedIn: () => void }) {
  const pending = useQuery({ queryKey: ["sso-link"], queryFn: () => api<PendingLink | null>("/auth/sso/link") });
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (pending.isPending) return <p className="text-sm text-muted">Loading…</p>;
  if (!pending.data) return <p className="text-sm text-muted">This link request has expired. Sign in with single sign-on again.</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/sso/link", { method: "POST", body: { password } });
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Linking failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <p className="text-sm">
        Account: <span className="font-medium">{pending.data.email}</span>
      </p>
      <label className="block text-sm">
        DemoIQ password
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
        {busy ? "Linking…" : `Link ${pending.data.label} and sign in`}
      </button>
      <p className="text-xs text-muted">From now on you can sign in with {pending.data.label}. Your password keeps working too.</p>
    </form>
  );
}

/** Where a single sign-on attempt lands when it didn't sign the person straight in. */
export function SsoResultPage({ onSignedIn }: { onSignedIn: () => void }) {
  const params = new URLSearchParams(useSearch());
  const raw = params.get("reason") ?? "";
  const reason = (raw in SSO_RESULT_MESSAGES ? raw : "idp_error") as SsoResultReason;
  const linking = reason === "link_password_required";

  return (
    <div className="mx-auto mt-16 w-full max-w-sm space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
      <h1 className="text-xl font-semibold tracking-tight">{linking ? "Link your DemoIQ account" : "Sign-in didn't finish"}</h1>
      <p className={linking ? "text-sm text-muted" : "text-sm"} role={linking ? undefined : "alert"}>
        {SSO_RESULT_MESSAGES[reason]}
      </p>
      {linking && <LinkAccountForm onSignedIn={onSignedIn} />}
      <Link href="/" className="inline-block text-sm text-primary hover:underline">
        Back to sign in
      </Link>
    </div>
  );
}
