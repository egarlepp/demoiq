# CLAUDE.md — DemoIQ

DemoIQ is a guided demo tool for SEs and sales reps (React 19 + Vite + Tailwind 4 client, Express 5 + Drizzle +
Postgres server, zod 4, vitest). User-facing words: Product, Product family,
Component (API and database names are `products`, `family`, `moduleLabel`). The project is published under the MIT
License and is not actively developed; `seed/content.json` ships only the starter roles.

## Releases: bump the version on every PR (mandatory)

Every PR, before it is opened:

1. Bump `version` in `package.json` (and `package-lock.json`, `npm install --package-lock-only`): **minor** (0.X.0) when
   the PR adds or changes a feature, **patch** (0.X.Y) when it only fixes things. Never reuse a version that is on
   `main`; if `main` moved past yours, bump again on top of it.
2. Add an entry for that version at the **top** of `shared/changelog.ts`: `version`, `date` (yyyy-MM-dd) and 1–4
   short bullets written for users, each with a category: `security`, `feature`, `improvement` or `fix` (pick the one a
   user would look under).
3. Put the version in the PR title and the commit subject, e.g. `Import solutions from CriteriaIQ (v0.26.0)`.

The version chip beside the DemoIQ name reads `package.json` (Vite `define`, `__APP_VERSION__`) and opens What's new
from `shared/changelog.ts`. `shared/changelog.test.ts` checks the top entry matches `package.json`, and CI runs
`npm run check:version` (version above the base branch's, changelog entry present). Run it locally after
`git fetch origin +refs/heads/main:refs/remotes/origin/main`.

## Before pushing

- `npm run check`, `TEST_DATABASE_URL=... npx vitest run`, `npm run build`, `npm run check:version`.
- Migrations: add a new file under `migrations/` (never edit an existing one).
- Light and dark mode for every UI change.
