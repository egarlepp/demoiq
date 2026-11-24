import { z } from "zod";

/**
 * Every setting an admin can change. Keys not listed here are refused by the API.
 * `secret: true` entries are stored encrypted and only ever reported as configured or not.
 * Later steps read these: the AI provider (Rescue Me), ImpactIQ (demo logging to the CRM),
 * and CriteriaIQ (creating a POC project).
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
} as const satisfies Record<string, { label: string; secret: boolean; schema: z.ZodType }>;

export type SettingKey = keyof typeof SETTINGS;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}
