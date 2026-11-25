import { z } from "zod";

/**
 * Every setting an admin can change. Keys not listed here are refused by the API.
 * `secret: true` entries are stored encrypted and only ever reported as configured or not.
 * Later steps read these: the AI provider (Rescue Me), ImpactIQ (demo logging to the CRM),
 * CriteriaIQ (creating a POC project), and Demo Transcripts (one call-recording provider).
 */
const httpsUrl = z
  .string()
  .trim()
  .url()
  .refine((u) => u.startsWith("https://") || u.startsWith("http://localhost"), "must use https://");

export const SETTINGS = {
  "ai.provider": { label: "AI provider", secret: false, schema: z.enum(["none", "anthropic", "openai", "azure-openai"]) },
  "ai.model": { label: "AI model", secret: false, schema: z.string().trim().min(1).max(200) },
  "ai.baseUrl": { label: "AI endpoint (Azure OpenAI only)", secret: false, schema: httpsUrl },
  "ai.apiKey": { label: "AI API key", secret: true, schema: z.string().trim().min(8).max(500) },
  "impactiq.baseUrl": { label: "ImpactIQ URL", secret: false, schema: httpsUrl },
  "impactiq.apiKey": {
    label: "ImpactIQ API key",
    secret: true,
    schema: z
      .string()
      .trim()
      .regex(/^iqk_[A-Za-z0-9_-]{20,}$/, "must be an ImpactIQ key (iqk_…)"),
  },
  "impactiq.activityType": { label: "ImpactIQ activity type", secret: false, schema: z.string().trim().min(1).max(200) },
  "criteriaiq.baseUrl": { label: "CriteriaIQ URL", secret: false, schema: httpsUrl },
  "criteriaiq.apiKey": { label: "CriteriaIQ API key", secret: true, schema: z.string().trim().min(8).max(500) },
  "transcripts.provider": {
    label: "Transcript provider",
    secret: false,
    schema: z.enum(["none", "gong", "kaia", "teams"]),
  },
  "transcripts.gong.baseUrl": { label: "Gong API URL", secret: false, schema: httpsUrl },
  "transcripts.gong.accessKey": { label: "Gong access key", secret: false, schema: z.string().trim().min(8).max(200) },
  "transcripts.gong.accessKeySecret": {
    label: "Gong access key secret",
    secret: true,
    schema: z.string().trim().min(8).max(500),
  },
  "transcripts.kaia.clientId": { label: "Outreach app id", secret: false, schema: z.string().trim().min(8).max(200) },
  "transcripts.kaia.clientSecret": { label: "Outreach app secret", secret: true, schema: z.string().trim().min(8).max(500) },
  "transcripts.kaia.refreshToken": { label: "Outreach refresh token", secret: true, schema: z.string().trim().min(8).max(2000) },
  "transcripts.teams.tenantId": {
    label: "Directory (tenant) id",
    secret: false,
    schema: z.string().trim().regex(/^[A-Za-z0-9.-]{3,100}$/, "must be a tenant GUID or a verified domain"),
  },
  "transcripts.teams.clientId": {
    label: "Application (client) id",
    secret: false,
    schema: z
      .string()
      .trim()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "must be the application (client) id GUID"),
  },
  "transcripts.teams.clientSecret": { label: "Client secret", secret: true, schema: z.string().trim().min(8).max(500) },
} as const satisfies Record<string, { label: string; secret: boolean; schema: z.ZodType }>;

export type SettingKey = keyof typeof SETTINGS;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

export const TRANSCRIPT_PROVIDERS = ["gong", "kaia", "teams"] as const;
export type TranscriptProvider = (typeof TRANSCRIPT_PROVIDERS)[number];
export const TRANSCRIPT_PROVIDER_LABELS: Record<TranscriptProvider, string> = {
  gong: "Gong",
  kaia: "Kaia (Outreach)",
  teams: "Microsoft Teams",
};
