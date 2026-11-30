/**
 * Calls the AI provider an admin configured under Admin → Integrations. Anthropic goes through
 * the official SDK; OpenAI and Azure OpenAI through their chat completions REST endpoints.
 * Every call is one short, non-streaming request with a timeout: Rescue Me answers live in a demo.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Db } from "../db";
import type { Env } from "../env";
import { readSetting } from "../lib/settings";
import { trimTrailingSlashes } from "@shared/strings";

export type AiProvider = "anthropic" | "openai" | "azure-openai";

export interface AiConfig {
  provider: AiProvider;
  model: string;
  apiKey: string;
  /** Azure OpenAI resource endpoint, like https://acme.openai.azure.com. */
  baseUrl: string | null;
}

/** Endpoint overrides, for tests. */
export interface AiEndpoints {
  anthropic?: string;
  openai?: string;
}

export interface AiRequest {
  system: string;
  user: string;
  maxTokens: number;
}

export interface AiReply {
  text: string;
  /** The model that actually answered (a fallback model, when the first one declined). */
  model: string;
}

export class AiError extends Error {
  constructor(
    message: string,
    /** True when the problem is the saved settings (key, model, endpoint), not a passing outage. */
    readonly config = false,
  ) {
    super(message);
  }
}

export const DEFAULT_MODELS: Record<AiProvider, string> = {
  anthropic: "claude-opus-5-5",
  openai: "gpt-4.1-mini",
  "azure-openai": "",
};

/** Models that accept the server-side fallback parameter: a declined request is retried on a fallback model. */
const ANTHROPIC_FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
/** Models whose thinking can't be turned off; for these, a low effort keeps answers quick. */
const ANTHROPIC_EFFORT_MODELS = /^claude-(fable|mythos|opus|sonnet|haiku)-5/;

const TIMEOUT_MS = 45_000;

/** The saved AI settings, or null when no provider is configured. */
export async function loadAiConfig(db: Db, env: Env): Promise<AiConfig | null> {
  const provider = (await readSetting(db, "ai.provider", env.ENCRYPTION_KEY)) as AiProvider | "none" | null;
  if (!provider || provider === "none") return null;
  const apiKey = await readSetting(db, "ai.apiKey", env.ENCRYPTION_KEY);
  if (!apiKey) return null;
  const model = (await readSetting(db, "ai.model", env.ENCRYPTION_KEY)) || DEFAULT_MODELS[provider];
  const baseUrl = await readSetting(db, "ai.baseUrl", env.ENCRYPTION_KEY);
  if (provider === "azure-openai" && (!baseUrl || !model)) return null;
  return { provider, model, apiKey, baseUrl };
}

async function callAnthropic(cfg: AiConfig, req: AiRequest, ep: AiEndpoints): Promise<AiReply> {
  const client = new Anthropic({ apiKey: cfg.apiKey, baseURL: ep.anthropic, timeout: TIMEOUT_MS, maxRetries: 1 });
  const fallback = ANTHROPIC_FALLBACK_MODELS.has(cfg.model);
  try {
    const res = await client.beta.messages.create({
      model: cfg.model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: [{ role: "user", content: req.user }],
      ...(ANTHROPIC_EFFORT_MODELS.test(cfg.model) ? { output_config: { effort: "low" as const } } : {}),
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    if (res.stop_reason === "refusal") throw new AiError("The AI declined to answer this question.");
    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    if (!text) throw new AiError("The AI returned an empty answer.");
    return { text, model: res.model };
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      throw new AiError("Anthropic refused the API key. Check it under Admin → Integrations.", true);
    }
    if (err instanceof Anthropic.NotFoundError || err instanceof Anthropic.BadRequestError) {
      throw new AiError(`Anthropic rejected the request (${err.status}): ${err.message}. Check the model name.`, true);
    }
    if (err instanceof Anthropic.RateLimitError) throw new AiError("Anthropic's rate limit was reached. Try again in a minute.");
    if (err instanceof Anthropic.APIConnectionTimeoutError) throw new AiError("The AI took too long to answer.");
    if (err instanceof Anthropic.APIConnectionError) throw new AiError("Couldn't reach Anthropic.");
    if (err instanceof Anthropic.APIError) throw new AiError(`Anthropic returned ${err.status ?? "an error"}.`);
    throw err;
  }
}

interface ChatCompletion {
  model?: string;
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
  error?: { message?: string };
}

async function callOpenAiCompatible(cfg: AiConfig, req: AiRequest, ep: AiEndpoints): Promise<AiReply> {
  const azure = cfg.provider === "azure-openai";
  const url = azure
    ? `${trimTrailingSlashes(cfg.baseUrl!)}/openai/deployments/${encodeURIComponent(cfg.model)}/chat/completions?api-version=2024-10-21`
    : `${trimTrailingSlashes(ep.openai ?? "https://api.openai.com")}/v1/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(azure ? { "api-key": cfg.apiKey } : { Authorization: `Bearer ${cfg.apiKey}` }),
  };
  const body = {
    ...(azure ? {} : { model: cfg.model }),
    max_completion_tokens: req.maxTokens,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
  };
  const name = azure ? "Azure OpenAI" : "OpenAI";
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new AiError(err instanceof Error && err.name === "TimeoutError" ? "The AI took too long to answer." : `Couldn't reach ${name}.`);
  }
  const json = (await res.json().catch(() => ({}))) as ChatCompletion;
  if (res.status === 401 || res.status === 403) throw new AiError(`${name} refused the API key. Check it under Admin → Integrations.`, true);
  if (res.status === 404 || res.status === 400)
    throw new AiError(`${name} rejected the request (${res.status}): ${json.error?.message ?? "check the model or deployment name"}.`, true);
  if (res.status === 429) throw new AiError(`${name}'s rate limit was reached. Try again in a minute.`);
  if (!res.ok) throw new AiError(`${name} returned ${res.status}.`);
  const choice = json.choices?.[0];
  if (choice?.message?.refusal) throw new AiError("The AI declined to answer this question.");
  const text = choice?.message?.content?.trim();
  if (!text) throw new AiError("The AI returned an empty answer.");
  return { text, model: json.model ?? cfg.model };
}

export function callAi(cfg: AiConfig, req: AiRequest, ep: AiEndpoints = {}): Promise<AiReply> {
  return cfg.provider === "anthropic" ? callAnthropic(cfg, req, ep) : callOpenAiCompatible(cfg, req, ep);
}
