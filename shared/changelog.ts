/**
 * DemoIQ's release notes, newest first. The version chip beside the DemoIQ name opens them as What's new.
 *
 * Every PR bumps the version in package.json and adds an entry here whose version matches it
 * (shared/changelog.test.ts and `npm run check:version` enforce both). Same categories as ImpactIQ
 * and CriteriaIQ.
 */
export const CHANGELOG_CATEGORIES = ["security", "feature", "improvement", "fix"] as const;
export type ChangelogCategory = (typeof CHANGELOG_CATEGORIES)[number];

export const CHANGELOG_CATEGORY_LABELS: Record<ChangelogCategory, string> = {
  security: "Security & Compliance",
  feature: "New Features",
  improvement: "Improvements",
  fix: "Fixes",
};

export interface ChangelogItem {
  category: ChangelogCategory;
  text: string;
}

export interface ChangelogEntry {
  version: string;
  /** yyyy-MM-dd */
  date: string;
  /** 1–4 short bullets. */
  highlights: ChangelogItem[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "0.28.3",
    date: "2026-12-04",
    highlights: [
      {
        category: "security",
        text: "Every change you make now carries a security token tied to your session, so another website can't make changes on your behalf.",
      },
    ],
  },
  {
    version: "0.28.2",
    date: "2026-11-30",
    highlights: [
      { category: "security", text: "Changes sent from another website are refused, on top of the existing same-site sign-in cookie." },
      { category: "security", text: "Page loads are rate limited, and URL clean-up can no longer be slowed down by unusual input." },
      { category: "fix", text: "Escaped HTML in synced documentation text is no longer decoded twice." },
    ],
  },
  {
    version: "0.28.1",
    date: "2026-11-30",
    highlights: [{ category: "security", text: "The CI workflow's GitHub token is limited to reading the repository." }],
  },
  {
    version: "0.28.0",
    date: "2026-11-30",
    highlights: [
      { category: "improvement", text: "Solutions are called Products again, grouped by product family, everywhere in the app." },
      { category: "improvement", text: "A new install starts with only the starter roles; add your own products and demo content under Admin → Content." },
      { category: "improvement", text: "The ImpactIQ integration is removed: finished demos are no longer sent to ImpactIQ, and setup no longer asks for a demo type." },
      { category: "feature", text: "DemoIQ is open source under the MIT License." },
    ],
  },
  {
    version: "0.27.2",
    date: "2026-11-25",
    highlights: [
      {
        category: "fix",
        text: "Copy icons and Import solutions now say when CriteriaIQ sends no solutions, instead of showing empty lists.",
      },
      {
        category: "fix",
        text: "When the CriteriaIQ key is the wrong kind, the message names the preset to pick and says Read and write keys don't work.",
      },
    ],
  },
  {
    version: "0.27.1",
    date: "2026-11-25",
    highlights: [
      {
        category: "security",
        text: "Updated a build-time tool (esbuild, used by the database tools) to a version without a known development-server flaw.",
      },
    ],
  },
  {
    version: "0.27.0",
    date: "2026-11-25",
    highlights: [
      { category: "feature", text: "Click the version beside the DemoIQ name to see what's new in each release." },
      { category: "improvement", text: "Every change now ships with a new version number and release notes." },
      { category: "improvement", text: "The POC card and CriteriaIQ settings now say project request, as CriteriaIQ does, instead of evaluation request." },
    ],
  },
  {
    version: "0.26.0",
    date: "2026-11-25",
    highlights: [
      {
        category: "feature",
        text: "Import solutions and their components from CriteriaIQ (Admin › Integrations › CriteriaIQ). New ones arrive as drafts with the solution's icon.",
      },
      { category: "feature", text: "Copy solution icons from CriteriaIQ, so both apps show the same pictures." },
      {
        category: "feature",
        text: "Combine several components in one demo, and fit the plan to a 30, 60, 90 or 120 minute meeting.",
      },
      {
        category: "improvement",
        text: "Sign-in settings moved into Integrations, beside a new Demo Transcripts card for Gong, Kaia and Microsoft Teams.",
      },
    ],
  },
  {
    version: "0.25.0",
    date: "2026-11-24",
    highlights: [
      { category: "feature", text: "Request a POC from a demo, and pause, audit and record the outcome of a demo." },
      { category: "feature", text: "Demo types come from ImpactIQ, and a demo can have several expected outcomes." },
      { category: "improvement", text: "Solution, Solution type and Component now use the same words as CriteriaIQ." },
      { category: "improvement", text: "The version now shows beside the DemoIQ name." },
    ],
  },
];

/** A release's bullets grouped by category, in display order, without empty groups. */
export function groupChangelogItems(items: readonly ChangelogItem[]): { category: ChangelogCategory; items: ChangelogItem[] }[] {
  return CHANGELOG_CATEGORIES.map((category) => ({ category, items: items.filter((i) => i.category === category) })).filter(
    (g) => g.items.length > 0,
  );
}

/** Compares two x.y.z versions: negative when a < b, 0 when equal, positive when a > b. Null when either isn't x.y.z. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : null);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}
