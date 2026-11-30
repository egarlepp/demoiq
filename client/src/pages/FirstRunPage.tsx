import { ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";

const field = "mt-1 w-full rounded-md border border-border bg-bg px-3 py-2";

/** First visit to a new install: create the first admin. Shown only while DemoIQ has no users. */
export function FirstRunPage({ onDone }: { onDone: () => void }) {
  const [token, setToken] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError("The passwords don't match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/setup", {
        method: "POST",
        body: { token, displayName, email, password },
      });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.code === "already_set_up") {
        onDone();
        return;
      }
      setError(err instanceof ApiError ? err.message : "Setup failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="mx-auto mt-10 w-full max-w-md space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm sm:mt-16"
    >
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <ShieldCheck className="size-6 text-primary" aria-hidden />
          <span>
            Set up Demo<span className="text-primary">IQ</span>
          </span>
        </h1>
        <p className="text-sm text-muted">
          Create the first admin account. You can add everyone else from Admin once you're in.
        </p>
      </div>
      <label className="block text-sm">
        Setup code
        <input
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className={`${field} font-mono uppercase tracking-wider`}
        />
        <span className="mt-1 block text-xs text-muted">
          It's in DemoIQ's log, on the line starting with [setup]. On Dokploy: open the DemoIQ service, then Logs.
        </span>
      </label>
      <label className="block text-sm">
        Your name
        <input
          autoComplete="name"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          className={field}
        />
      </label>
      <label className="block text-sm">
        Email
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={field}
        />
      </label>
      <label className="block text-sm">
        Password
        <input
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={field}
        />
        <span className="mt-1 block text-xs text-muted">At least 12 characters.</span>
      </label>
      <label className="block text-sm">
        Confirm password
        <input
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={field}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button
        disabled={busy}
        className="w-full rounded-md bg-primary px-3 py-2 font-medium text-primary-text disabled:opacity-60"
      >
        {busy ? "Creating your account…" : "Create admin account"}
      </button>
    </form>
  );
}
