/**
 * DemoIQ's starting groups for personas and product relevance for pains. The old HTML
 * tool had neither, so these are a best first guess for admins to correct in the admin
 * console. They are applied when legacy HTML is converted, and backfilled into
 * existing installs by migration 0001.
 */
export const PERSONA_GROUPS: Record<string, string[]> = {
  Security: ["ciso", "security-analyst", "soc"],
  IT: ["it-director", "it-mgr", "sysadmin", "cto", "ops"],
  "Compliance & risk": ["compliance", "dpo", "risk", "legal"],
  Business: ["finance", "coo", "procurement", "hr"],
  "Partners & sales": ["msp", "sdr"],
};

/** Empty list = relevant to every product. */
export const PAIN_PRODUCTS: Record<string, string[]> = {
  visibility: [],
  compliance: ["1secure", "auditor", "entraid", "dataclass", "pingcastle"],
  insider: ["auditor", "entraid", "epp", "dataclass", "1secure"],
  privilege: ["privilege", "auditor", "entraid", "pingcastle"],
  data: ["dataclass", "epp", "auditor"],
  dlp: ["epp", "dataclass"],
  ad: ["pingcastle", "auditor", "1secure", "privilege"],
  ransomware: ["auditor", "1secure", "pingcastle", "privilege"],
  cloud: ["entraid", "1secure"],
  overprovisioned: ["auditor", "entraid", "privilege", "pingcastle", "dataclass"],
  gdpr: ["dataclass", "auditor", "epp"],
  cyberessentials: [],
  "msp-visibility": ["1secure"],
  offboarding: ["auditor", "entraid", "privilege"],
  "shadow-it": ["epp", "entraid"],
  "board-reporting": [],
  "stale-data": ["dataclass", "auditor"],
  "third-party": ["privilege", "entraid", "auditor"],
};

export function personaGroup(slug: string): string {
  for (const [group, slugs] of Object.entries(PERSONA_GROUPS)) if (slugs.includes(slug)) return group;
  return "Other";
}
