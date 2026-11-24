import http from "node:http";
import { ConfigError } from "./env";
import { EncryptionKeyChangedError } from "./key-check";
import { DataDirError } from "./secrets";

/**
 * When DemoIQ can't start, it doesn't exit (a container that exits gets restarted in a loop and shows only "bad
 * gateway"). It serves this page instead, with what's wrong and how to fix it, and /api/health answers 503 so the
 * container shows as unhealthy. Problems that can clear up on their own (the database not answering yet) are retried.
 */

export interface StartupProblem {
  title: string;
  /** Plain sentences; each is a paragraph. */
  details: string[];
  /** Specific bad settings, one per line. */
  items?: string[];
  /** Steps that fix it. */
  fix: string[];
  /** Try starting again by itself (on a timer) instead of waiting for a restart. */
  retry: boolean;
}

const DB_UNREACHABLE = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ECONNRESET",
  "57P03",
  "EHOSTUNREACH",
]);
const DB_AUTH = new Set(["28P01", "28000"]);

function errCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code;
}

export function describeStartupError(err: unknown): StartupProblem {
  if (err instanceof ConfigError) {
    const missingDb = err.issues.some((i) => i.startsWith("DATABASE_URL"));
    return {
      title: missingDb ? "DemoIQ has no database to use" : "A DemoIQ setting isn't valid",
      details: missingDb
        ? ["DATABASE_URL isn't set. DemoIQ keeps everything in Postgres, so it needs one to start."]
        : ["These environment variables have values DemoIQ can't use:"],
      items: err.issues,
      fix: missingDb
        ? [
            "Deploy with docker-compose.yml (on Dokploy: a Compose service). It runs Postgres alongside DemoIQ and sets DATABASE_URL for you.",
            "Or set DATABASE_URL to an existing Postgres 16 or newer, like postgresql://user:password@host:5432/demoiq.",
            "Then redeploy or restart DemoIQ.",
          ]
        : ["Correct or remove the settings above, then redeploy or restart DemoIQ."],
      retry: false,
    };
  }
  if (err instanceof DataDirError) {
    return {
      title: "DemoIQ can't save its keys",
      details: [
        `DemoIQ generates its session secret and encryption key on the first start and keeps them in ${err.dir}. ${err.reason}.`,
      ],
      fix: [
        `Mount a writable volume at ${err.dir} (docker-compose.yml does this for you), or set DATA_DIR to a writable folder.`,
        "Or set SESSION_SECRET and ENCRYPTION_KEY yourself (each: openssl rand -hex 32).",
        "Then redeploy or restart DemoIQ.",
      ],
      retry: false,
    };
  }
  if (err instanceof EncryptionKeyChangedError) {
    return {
      title: "DemoIQ's encryption key changed",
      details: [
        `The ${err.storedSecrets} API key(s) and client secret(s) saved in DemoIQ were encrypted with a different key, so they can't be read.`,
        "This usually means the data volume holding the generated key was lost on a redeploy.",
      ],
      fix: [
        "Best: put the old key back. Restore the data volume, or set ENCRYPTION_KEY to the old value.",
        "Or start over on those secrets: set ACCEPT_NEW_ENCRYPTION_KEY=true and restart. The saved API keys and sign-in client secrets are cleared, and an admin enters them again. Remove the setting afterwards.",
      ],
      retry: false,
    };
  }
  const code = errCode(err);
  const message = err instanceof Error ? err.message : String(err);
  if (code && DB_AUTH.has(code)) {
    return {
      title: "DemoIQ can't sign in to its database",
      details: [`Postgres refused the user or password in DATABASE_URL (${message}).`],
      fix: [
        "Check the user and password in DATABASE_URL.",
        "With the bundled Postgres: it keeps the password it was first created with, so if POSTGRES_PASSWORD changed since, set it back.",
      ],
      retry: true,
    };
  }
  if (code && DB_UNREACHABLE.has(code)) {
    return {
      title: "DemoIQ can't reach its database",
      details: [
        `Postgres isn't answering at the address in DATABASE_URL (${message}). DemoIQ keeps trying every 30 seconds.`,
      ],
      fix: ["Check that the Postgres service is running and that the host and port in DATABASE_URL are right."],
      retry: true,
    };
  }
  return {
    title: "DemoIQ couldn't start",
    details: [message],
    fix: [
      "Check the app's log for details, then redeploy or restart DemoIQ. DemoIQ also tries again every 30 seconds.",
    ],
    retry: true,
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function startupErrorHtml(p: StartupProblem): string {
  const paras = p.details.map((d) => `<p>${esc(d)}</p>`).join("");
  const items = p.items?.length
    ? `<ul class="items">${p.items.map((i) => `<li><code>${esc(i)}</code></li>`).join("")}</ul>`
    : "";
  const fix = p.fix.map((f) => `<li>${esc(f)}</li>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DemoIQ isn't running</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#1b1f24;--muted:#5b6470;--border:#dde1e6;--accent:#b42318;--code:#f0f2f5}
@media (prefers-color-scheme:dark){:root{--bg:#0f1216;--card:#171b21;--text:#e7eaee;--muted:#9aa4b0;--border:#2a3038;--accent:#f97066;--code:#20262e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:40rem;margin:3rem auto;padding:0 1rem}
.card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:1.5rem}
h1{font-size:1.35rem;margin:0 0 .75rem;color:var(--accent)}h2{font-size:1rem;margin:1.25rem 0 .5rem}
p{margin:.5rem 0}ul,ol{margin:.5rem 0;padding-left:1.25rem}li{margin:.3rem 0}
code{background:var(--code);border-radius:4px;padding:.1rem .3rem;font-size:.9em;overflow-wrap:anywhere}
.muted{color:var(--muted);font-size:.875rem;margin-top:1rem}
</style></head>
<body><main><div class="card">
<h1>${esc(p.title)}</h1>${paras}${items}
<h2>How to fix it</h2><ol>${fix}</ol>
<p class="muted">${p.retry ? "DemoIQ retries on its own; reload this page in a minute." : "Reload this page after redeploying."}</p>
</div></main></body></html>`;
}

/** Serves the error page on the app's port until stop() is called. Uses node:http so nothing else can fail. */
export function serveStartupError(port: number, getProblem: () => StartupProblem): { stop: () => Promise<void> } {
  const server = http.createServer((req, res) => {
    const p = getProblem();
    res.setHeader("Cache-Control", "no-store");
    if ((req.url ?? "").startsWith("/api/")) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          data: null,
          error: { code: "not_started", message: p.title },
        }),
      );
      return;
    }
    res.writeHead(503, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(startupErrorHtml(p));
  });
  server.listen(port, () => console.log(`[startup] serving the startup error page on :${port}`));
  return {
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
