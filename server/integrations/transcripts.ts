/**
 * Demo Transcripts: one call-recording provider an admin picks under Admin → Integrations, so DemoIQ
 * can later read what was said on the demo call. This step stores the connection and checks it:
 *
 * - Gong: an API access key and secret (Gong → Company settings → Ecosystem → API), sent as basic
 *   auth to the account's own API URL. The check lists one user.
 * - Kaia (Outreach): an Outreach OAuth app id and secret plus a refresh token. The check trades the
 *   refresh token for an access token; Outreach replaces the refresh token each time, so the caller
 *   saves the new one.
 * - Microsoft Teams: an Entra ID app with the application permission OnlineMeetingTranscript.Read.All.
 *   The check gets a Graph token for the app and reads which permissions it carries.
 */
import { TRANSCRIPT_PROVIDER_LABELS, type TranscriptProvider } from "@shared/settings-registry";
import type { Db } from "../db";
import type { Env } from "../env";
import { readSetting } from "../lib/settings";
import { trimTrailingSlashes } from "@shared/strings";

const TIMEOUT_MS = 20_000;
export const GONG_DEFAULT_URL = "https://api.gong.io";
export const TEAMS_TRANSCRIPT_PERMISSION = "OnlineMeetingTranscript.Read.All";

/** Hosts the checks call. Tests point them at a local fake. */
export interface TranscriptEndpoints {
  outreachToken: string;
  microsoftLogin: string;
}
export const DEFAULT_ENDPOINTS: TranscriptEndpoints = {
  outreachToken: "https://api.outreach.io/oauth/token",
  microsoftLogin: "https://login.microsoftonline.com",
};

export type TranscriptConfig =
  | { provider: "gong"; baseUrl: string; accessKey: string; accessKeySecret: string }
  | { provider: "kaia"; clientId: string; clientSecret: string; refreshToken: string }
  | { provider: "teams"; tenantId: string; clientId: string; clientSecret: string };

export class TranscriptError extends Error {}

export type LoadResult =
  | { status: "off" }
  | { status: "incomplete"; provider: TranscriptProvider }
  | { status: "ready"; config: TranscriptConfig };

/** The chosen provider and its saved settings. */
export async function loadTranscriptConfig(db: Db, env: Env): Promise<LoadResult> {
  const read = (key: Parameters<typeof readSetting>[1]) => readSetting(db, key, env.ENCRYPTION_KEY);
  const provider = await read("transcripts.provider");
  if (provider === "gong") {
    const [baseUrl, accessKey, accessKeySecret] = await Promise.all([
      read("transcripts.gong.baseUrl"),
      read("transcripts.gong.accessKey"),
      read("transcripts.gong.accessKeySecret"),
    ]);
    if (!accessKey || !accessKeySecret) return { status: "incomplete", provider };
    return {
      status: "ready",
      config: { provider, baseUrl: trimTrailingSlashes(baseUrl ?? GONG_DEFAULT_URL), accessKey, accessKeySecret },
    };
  }
  if (provider === "kaia") {
    const [clientId, clientSecret, refreshToken] = await Promise.all([
      read("transcripts.kaia.clientId"),
      read("transcripts.kaia.clientSecret"),
      read("transcripts.kaia.refreshToken"),
    ]);
    if (!clientId || !clientSecret || !refreshToken) return { status: "incomplete", provider };
    return { status: "ready", config: { provider, clientId, clientSecret, refreshToken } };
  }
  if (provider === "teams") {
    const [tenantId, clientId, clientSecret] = await Promise.all([
      read("transcripts.teams.tenantId"),
      read("transcripts.teams.clientId"),
      read("transcripts.teams.clientSecret"),
    ]);
    if (!tenantId || !clientId || !clientSecret) return { status: "incomplete", provider };
    return { status: "ready", config: { provider, tenantId, clientId, clientSecret } };
  }
  return { status: "off" };
}

export interface TranscriptTestResult {
  /** What the admin sees after a passing check. */
  message: string;
  /** Kaia only: the refresh token Outreach issued in place of the saved one. */
  newRefreshToken?: string;
}

async function send(provider: TranscriptProvider, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const name = TRANSCRIPT_PROVIDER_LABELS[provider];
    throw new TranscriptError(
      err instanceof Error && err.name === "TimeoutError"
        ? `${name} took too long to answer.`
        : `Couldn't reach ${name}. Check the URL and that the server can reach it.`,
    );
  }
}

async function json(res: Response): Promise<Record<string, unknown>> {
  const body: unknown = await res.json().catch(() => ({}));
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

async function testGong(cfg: Extract<TranscriptConfig, { provider: "gong" }>): Promise<TranscriptTestResult> {
  const auth = Buffer.from(`${cfg.accessKey}:${cfg.accessKeySecret}`).toString("base64");
  const res = await send("gong", `${cfg.baseUrl}/v2/users?limit=1`, { headers: { Authorization: `Basic ${auth}` } });
  if (res.status === 401) throw new TranscriptError("Gong refused the access key and secret.");
  if (res.status === 403)
    throw new TranscriptError("The Gong key can't read users. Check the API URL: Gong shows the right one next to the key.");
  if (!res.ok) throw new TranscriptError(`Gong returned ${res.status}.`);
  return { message: "Connected to Gong." };
}

async function testKaia(
  cfg: Extract<TranscriptConfig, { provider: "kaia" }>,
  endpoints: TranscriptEndpoints,
): Promise<TranscriptTestResult> {
  const res = await send("kaia", endpoints.outreachToken, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
    }),
  });
  const body = await json(res);
  if (res.status === 400 || res.status === 401)
    throw new TranscriptError(
      "Outreach refused the app id, secret or refresh token. Create a new refresh token and save it again.",
    );
  if (!res.ok || typeof body.access_token !== "string") throw new TranscriptError(`Outreach returned ${res.status}.`);
  return {
    message: "Connected to Outreach for Kaia.",
    newRefreshToken: typeof body.refresh_token === "string" ? body.refresh_token : undefined,
  };
}

/** The application permissions ("roles") in a Microsoft access token. The token isn't verified: Microsoft just issued it to us. */
export function tokenRoles(token: string): string[] {
  const payload = token.split(".")[1];
  if (!payload) return [];
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const roles = (claims as { roles?: unknown }).roles;
    return Array.isArray(roles) ? roles.filter((r): r is string => typeof r === "string") : [];
  } catch {
    return [];
  }
}

async function testTeams(
  cfg: Extract<TranscriptConfig, { provider: "teams" }>,
  endpoints: TranscriptEndpoints,
): Promise<TranscriptTestResult> {
  const url = `${endpoints.microsoftLogin}/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`;
  const res = await send("teams", url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  const body = await json(res);
  if (!res.ok || typeof body.access_token !== "string") {
    const detail = typeof body.error_description === "string" ? body.error_description.split(/\r?\n/)[0]!.trim().replace(/\.$/, "") : "";
    throw new TranscriptError(
      `Microsoft refused the tenant id, client id or secret${detail ? `: ${detail}` : ` (${res.status})`}.`,
    );
  }
  if (!tokenRoles(body.access_token).includes(TEAMS_TRANSCRIPT_PERMISSION)) {
    throw new TranscriptError(
      `The app signs in, but it can't read meeting transcripts yet. In Entra ID, add the Microsoft Graph application permission ${TEAMS_TRANSCRIPT_PERMISSION} and grant admin consent.`,
    );
  }
  return { message: "Connected to Microsoft Teams. The app can read meeting transcripts." };
}

/** Checks the saved connection without reading any call. */
export function testTranscripts(
  cfg: TranscriptConfig,
  endpoints: TranscriptEndpoints = DEFAULT_ENDPOINTS,
): Promise<TranscriptTestResult> {
  switch (cfg.provider) {
    case "gong":
      return testGong(cfg);
    case "kaia":
      return testKaia(cfg, endpoints);
    case "teams":
      return testTeams(cfg, endpoints);
  }
}
