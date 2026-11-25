import { z } from "zod";
import { ROLES, type Role } from "./roles";

/** Single sign-on providers, named as in CriteriaIQ so settings and docs read the same across the apps. */
export const SSO_PROVIDERS = ["okta", "azure"] as const;
export type SsoProvider = (typeof SSO_PROVIDERS)[number];

export const SSO_LABELS: Record<SsoProvider, string> = { okta: "Okta", azure: "Microsoft" };

export function isSsoProvider(v: unknown): v is SsoProvider {
  return typeof v === "string" && (SSO_PROVIDERS as readonly string[]).includes(v);
}

/** Entra endpoints that accept any tenant. Refused so sign-in is pinned to one directory. */
export const AZURE_MULTI_TENANT = new Set(["common", "organizations", "consumers"]);

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, "must be a domain like example.com");

/** What an admin saves in the Okta or Entra ID card on Admin → Integrations. A blank client secret keeps the saved one. */
export const ssoConfigBody = z.object({
  enabled: z.boolean(),
  issuerUrl: z.string().trim().max(500).default(""),
  tenantId: z.string().trim().max(200).default(""),
  clientId: z.string().trim().max(500).default(""),
  clientSecret: z.string().trim().max(2000).default(""),
  allowNewUsers: z.boolean().default(false),
  allowedDomains: z.array(domain).max(50).default([]),
  defaultRole: z.enum(["rep", "se"]).default("rep"),
  groupClaim: z.string().trim().min(1).max(100).default("groups"),
  roleMapping: z
    .array(z.object({ group: z.string().trim().min(1).max(300), role: z.enum(ROLES) }))
    .max(100)
    .default([])
    .refine((rows) => new Set(rows.map((r) => r.group)).size === rows.length, "each group can be mapped once"),
  syncRoleOnSignIn: z.boolean().default(false),
});
export type SsoConfigBody = z.input<typeof ssoConfigBody>;

/** The admin view of a provider's settings. The secret is reported only as set or not. */
export interface SsoConfigView {
  provider: SsoProvider;
  label: string;
  enabled: boolean;
  issuerUrl: string;
  tenantId: string;
  clientId: string;
  clientSecretSet: boolean;
  allowNewUsers: boolean;
  allowedDomains: string[];
  defaultRole: Role;
  groupClaim: string;
  roleMapping: { group: string; role: Role }[];
  syncRoleOnSignIn: boolean;
  redirectUri: string;
  updatedAt: string | null;
}

/**
 * Why a single sign-on attempt stopped. The callback redirects to /sso/result?reason=…
 * and the page shows the matching message.
 */
export const SSO_RESULT_MESSAGES = {
  sso_disabled: "Single sign-on isn't turned on. Sign in with your email and password, or ask an admin.",
  rate_limited: "Too many sign-in attempts. Try again in 15 minutes.",
  callback_expired: "The sign-in took too long or was already used. Start again.",
  idp_error: "The identity provider didn't complete the sign-in. Try again, or ask an admin to check the single sign-on settings.",
  no_email: "Your identity provider didn't send an email address, so DemoIQ can't tell who you are. Ask an admin.",
  email_not_verified: "Your identity provider hasn't verified your email address. Guest accounts can't sign in.",
  no_account: "There's no DemoIQ account for you yet. Ask an admin to add you.",
  domain_not_allowed: "Your email domain isn't allowed to create a DemoIQ account. Ask an admin.",
  linked_to_other_identity: "Your DemoIQ account is already linked to a different sign-in. Ask an admin to unlink it.",
  email_in_use: "Your identity provider now reports an email address that another DemoIQ account uses. Ask an admin.",
  user_disabled: "Your DemoIQ account is disabled. Ask an admin.",
  link_password_required: "You already have a DemoIQ account. Confirm it's you with your DemoIQ password, once, to link it.",
} as const;
export type SsoResultReason = keyof typeof SSO_RESULT_MESSAGES;
