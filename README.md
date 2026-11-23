# DemoIQ

DemoIQ guides SEs and sales reps through a product demo: setup, discovery questions, step-by-step talk tracks, objection and competitor handling, and the wrap-up. It replaces the single-file "Demo Pilot" HTML tool with a hosted app whose content lives in a database that admins can edit.

It is built on the same stack as ImpactIQ and CriteriaIQ (React, Vite, Express 5, Drizzle, Postgres) and ships as a Docker Compose stack.

## Status

Steps 1 and 2 of 4 are done, and step 3 (admin console) is under way: 3a (content admin) and 3b (single sign-on) are in.

**Foundation (step 1):** the Postgres content library, starter content converted from the old HTML tool, email and password sign-in with `rep`, `se` and `admin` roles, encrypted settings, an audit log and Docker Compose.

**Guided demo (step 2):**
- **Setup:** pick the product, then the module where there is one. Pains most relevant to the product are listed first, roles are grouped, and both lists can be filtered. The prospect name is optional and personalises the talk track.
- **Discovery:** one question at a time. A live "demo focus" panel shows what each answer means for the demo.
- **Demo screen:**
  - Step list with time per step against target, plus an overall clock that ignores skipped steps.
  - Talk track, actions, key points, a check-in question and notes for each step.
  - Tools panel with Rescue Me (knowledge base search), objections, competitor cards (with "mentioned on the call"), and the discovery focus.
- **Search and shortcuts:** `Ctrl/Cmd+K` searches steps, objections, competitors and answers. Keyboard shortcuts: `→`/`←` move between steps, `S` skips, `/` opens Rescue Me, `N` goes to notes and `?` shows help.
- **Wrap-up:** what resonated, the next step agreed and notes, with a live summary to copy and a printable run sheet.
- **Saving:** every demo is saved as it runs, so a refresh or a closed laptop resumes where you were. Rescue Me questions that have no saved answer are kept with the demo so the team can fill the gaps.

**Admin console (step 3a)**, at `/admin` for admins:
- **Content:** edit products, demo steps, discovery questions, objections, competitor cards, Rescue Me answers, roles and pains. New items start as drafts, which only admins see (also in the demo flow, to preview them). Items can be published, unpublished, retired, reordered and marked as reviewed; "never reviewed" and anything not reviewed in 180 days is flagged.
- **History:** every change stores a full copy of the item. Any earlier version can be restored; restoring changes the content but not whether it is published. Starter content keeps its original as version 1 from its first edit.
- **Edits to published items go live on save.** There is no separate draft copy of a published item; version history is the rollback.
- **Usage:** demos started, completion rate and average length; the most-skipped steps, steps that run past their planned time, Rescue Me questions with no answer (with a shortcut to write one), agreed next steps and demos per presenter.
- **Users, integrations and audit log:** add users, change roles, disable accounts and reset passwords; save the AI, ImpactIQ and CriteriaIQ settings (keys stored encrypted); browse the audit log.

**Single sign-on (step 3b)**, under Admin → Sign-in. It follows the same rules as CriteriaIQ:
- Okta and Microsoft Entra ID over OpenID Connect (authorization code flow with PKCE, state and nonce, each used once). Entra is pinned to one tenant.
- Accounts are matched by the provider's user id (Okta `sub`, Entra `oid`), never by email. The email must be verified; Entra guest accounts are refused.
- Someone who already has a DemoIQ account confirms their DemoIQ password once to link it. Admins can unlink an identity on the Users page.
- Optional account creation on first sign-in, limited to listed email domains, with a group-to-role mapping (highest role wins) that can be re-applied at every sign-in. The last active admin is never demoted.
- Email and password sign-in stays on, so an admin can always get in. `SSO_DISABLE=true` turns single sign-on off from the server.
- Set `PUBLIC_APP_URL` to DemoIQ's real address: the redirect URI shown on the Sign-in page is built from it.

Still to come: documentation sources (the rest of step 3), and then the integrations themselves (AI answers in Rescue Me, logging demos to the CRM through ImpactIQ, creating CriteriaIQ POC projects).

## Run with Docker

```bash
cp .env.example .env      # fill in POSTGRES_PASSWORD, SESSION_SECRET, ENCRYPTION_KEY and the BOOTSTRAP_ADMIN_* values
docker compose up -d --build
```

Open http://localhost:5000 and sign in as the bootstrap admin. On startup DemoIQ applies database migrations, creates the bootstrap admin when there are no users, and imports `seed/content.json` when there is no content. Restarts change none of these.

Persona groups and the pain-to-product mapping in `scripts/starter-taxonomy.ts` are a first guess (the old tool had neither). Admins can correct them under Admin → Roles and Admin → Pains.

Back up `ENCRYPTION_KEY`. Without it the stored API keys cannot be decrypted, and each one has to be entered again.

Behind a reverse proxy, set `PUBLIC_APP_URL` to the `https://` address (this turns on secure cookies) and `TRUST_PROXY=1`.

## Develop

```bash
npm install
export DATABASE_URL=postgres://demoiq:demoiq@localhost:5432/demoiq
export SESSION_SECRET=$(openssl rand -hex 32) ENCRYPTION_KEY=$(openssl rand -hex 32)
export BOOTSTRAP_ADMIN_EMAIL=you@example.com BOOTSTRAP_ADMIN_PASSWORD='a-long-password'
npm run dev               # API on :5000
npx vite                  # client on :5173, proxies /api to :5000
```

| Command | What it does |
|---|---|
| `npm run check` | Type check |
| `npm test` | Unit tests. Set `TEST_DATABASE_URL` to a disposable database to also run the API tests; its `public` schema is dropped |
| `npm run build` | Client bundle to `dist/public`, server bundle to `dist/server` |
| `npm run db:generate` | Generate a migration after changing `shared/schema.ts` |
| `npm run content:extract -- <file.html>` | Convert a legacy Demo Pilot HTML file into `seed/content.json` |
| `npm run content:import -- [file.json]` | Load a content file. Additive only: existing rows are never overwritten |

## Layout

```
client/    React app (Vite, Tailwind 4, TanStack Query, wouter)
server/    Express API: auth, admin (content, usage, users, settings, audit), content, demos, startup bootstrap
client/src/admin/  Admin console screens
shared/    Drizzle schema, roles, settings registry, seed-content schema
scripts/   Legacy HTML converter
seed/      Starter content extracted from Demo Pilot (Updated) 1.html
migrations/ Drizzle SQL migrations, applied at startup
```

## API

Every response is `{ data, error }`. Content and admin routes need a signed-in session.

| Method | Path | Who |
|---|---|---|
| GET | `/api/health` | anyone |
| POST | `/api/auth/login`, `/api/auth/logout` · GET `/api/auth/me` | anyone |
| GET | `/api/content/catalog`, `/api/content/products/:slug`, `/api/content/kb?product=` | signed in |
| GET/POST | `/api/demos` · GET/PATCH `/api/demos/:id` · POST `/api/demos/:id/complete`, `/api/demos/:id/abandon` | signed in; a demo can be changed only by its presenter, and admins can read any demo |
| GET/POST/PATCH | `/api/admin/users[/:id]` | admin |
| GET/PUT | `/api/admin/settings[/:key]` | admin |
| GET | `/api/admin/audit?limit=` | admin |
| GET/POST | `/api/admin/content/:type` (`?product=`, `?status=`) · GET/PUT `/api/admin/content/:type/:key` | admin; types: product, step, discovery, objection, competitor, kb, persona, pain |
| POST | `/api/admin/content/:type/:key/status`, `/api/admin/content/:type/:key/reviewed`, `/api/admin/content/:type/reorder` | admin |
| GET/POST | `/api/admin/content/:type/:key/versions` · POST `/api/admin/content/:type/:key/versions/:version/restore` | admin |
| GET | `/api/admin/insights?days=&product=` | admin |
| GET | `/api/auth/sso/status` · `/api/auth/sso/:provider/login` · `/api/auth/sso/:provider/callback` | anyone; provider is `okta` or `azure` |
| GET/POST | `/api/auth/sso/link` | the browser that just signed in with SSO; links an existing account after its password is confirmed |
| GET · PUT · POST | `/api/admin/sso` · `/api/admin/sso/:provider` · `/api/admin/sso/:provider/test` | admin |

People are matched to ImpactIQ and CriteriaIQ by trimmed, lower-cased email, the same rule those apps use.
