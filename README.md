# DemoIQ

DemoIQ guides SEs and sales reps through a product demo: setup, discovery questions, step-by-step talk tracks, objection and competitor handling, and the wrap-up. It replaces the single-file "Demo Pilot" HTML tool with a hosted app whose content lives in a database that admins can edit.

It is built on the same stack as ImpactIQ and CriteriaIQ (React, Vite, Express 5, Drizzle, Postgres) and ships as a Docker Compose stack.

## Status

Steps 1 to 3 of 4 are done, and step 4 (integrations) is under way: 4a (Rescue Me answers from the docs) is in.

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

**Documentation sources (step 3c)**, under Admin → Documentation sources. DemoIQ copies product documentation into Postgres and keeps it current, so Rescue Me can answer from it in step 4:
- **GitHub repositories**, like `netwrix/docs`: list the folders to copy (`docs/auditor/10.9`, `docs/kb/auditor`) and, optionally, a branch and an access token (stored encrypted; needed for private repositories and to raise GitHub's 60-requests-an-hour anonymous limit). Markdown and MDX files are read; unchanged files are recognised by their git hash and not downloaded again. Folders are listed one at a time, so very large repositories work as long as each listed folder has under about 100,000 files.
- **Websites**, including sites that gather docs for several products: DemoIQ reads the sitemap when there is one, otherwise follows links from the start page, and stays within the start page's folder or the URL prefixes you list. It honours robots.txt and `noindex`, sends a few requests at a time, and only fetches public addresses (redirects included), so a source can't be pointed at DemoIQ's own network.
- Each source has a page limit, a skip list, the products it covers (none means all), and a sync schedule (or manual only). The page shows the status, page count, last and next sync, and what the last sync did; "Sync now" runs one straight away.
- A page that fails to download keeps its last good copy. A page that is gone (deleted file, 404) is removed. If DemoIQ restarts mid-sync the run is marked interrupted and runs again at its next scheduled time.
- Search is Postgres full-text search over sections split at headings (headings count more than body text). "Try a search" on the page shows what Rescue Me will find.

**Rescue Me answers from the docs (step 4a).** When Rescue Me has no saved answer, it searches the synced documentation for the demo's product. With an AI provider set up under Admin → Integrations (Anthropic, OpenAI or Azure OpenAI), it drafts a two-to-four-sentence answer from the best passages and links each claim to its page. Without one, it shows the matching passages.
- The AI answers only from the passages DemoIQ sends it, and says so when they don't cover the question. If nothing in the docs matches, no AI call is made and the safe response is shown.
- With a saved answer, Rescue Me shows it straight away plus up to three related doc pages, without an AI call.
- Anthropic defaults to `claude-opus-5-5` at low effort, so answers come back quickly, with Anthropic's server-side fallback switched on (a declined request is retried on a fallback model). Set "AI model" to use another model; for Azure OpenAI it is the deployment name.
- Each person can ask 20 questions a minute. "Test connection" on the Integrations page checks the saved settings with one tiny request.
- Questions are still saved with the demo, so the Usage page keeps showing the ones without a saved answer.

**Demos logged to the CRM through ImpactIQ (step 4b).** With ImpactIQ set up under Admin → Integrations, each finished demo is sent to ImpactIQ's Activity Log API (`POST /api/v1/activities/log`, ImpactIQ 1.481 or later).
- It lands as a **draft** activity on the presenter's ImpactIQ Activities list, matched by email, with the demo summary as its notes. The presenter links the opportunity and approves it in ImpactIQ, and ImpactIQ logs it to the CRM. Nothing reaches the CRM without that approval.
- The key is created by an ImpactIQ App Admin under My Settings → API Keys with the `activities:log` scope. "ImpactIQ activity type" defaults to `Demo`. "Test connection" checks the URL and key without logging anything.
- Finishing a demo never waits on ImpactIQ. The wrap-up page shows "Logged to ImpactIQ" with a link, or the reason it failed and a Try again button. The demo id is sent as ImpactIQ's `externalRef`, so a retry never logs a demo twice. A send cut short by a restart is marked failed for retry.

Still to come: creating CriteriaIQ POC projects, then the DemoIQ REST API and read-only MCP.

## Run with Docker

```bash
cp .env.example .env      # fill in POSTGRES_PASSWORD, SESSION_SECRET, ENCRYPTION_KEY and the BOOTSTRAP_ADMIN_* values
docker compose up -d --build
```

Open http://localhost:5000 and sign in as the bootstrap admin. On startup DemoIQ waits for Postgres, creates the database if it's missing, applies migrations, creates the bootstrap admin when there are no users, and imports `seed/content.json` when there is no content. Restarts change none of these.

Persona groups and the pain-to-product mapping in `scripts/starter-taxonomy.ts` are a first guess (the old tool had neither). Admins can correct them under Admin → Roles and Admin → Pains.

Back up `ENCRYPTION_KEY`. Without it the stored API keys cannot be decrypted, and each one has to be entered again.

Behind a reverse proxy, set `PUBLIC_APP_URL` to the `https://` address (this turns on secure cookies) and `TRUST_PROXY=1`.

## Deploy on Dokploy

DemoIQ needs one Postgres database (16 or newer). On every start it waits for Postgres, creates the database named in
`DATABASE_URL` if it's missing, applies migrations, creates the bootstrap admin and loads the starter content, so there
are no manual database steps. The app itself keeps no files: everything lives in Postgres.

**Option A: Application + a Dokploy Postgres** (the Dockerfile build)

1. In the project, **Create Service → Database → PostgreSQL**. Deploy it, then copy its **Internal Connection URL**.
   Dokploy keeps its data on its own volume; turn on its **Backups** if you have an S3 destination.
2. In the DemoIQ application, **General → Build Type: Dockerfile** (path `Dockerfile`).
3. **Environment**:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | the Internal Connection URL from step 1 |
   | `SESSION_SECRET` | `openssl rand -hex 32` |
   | `ENCRYPTION_KEY` | `openssl rand -hex 32`. Keep a copy: losing it means re-entering every stored API key |
   | `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | the first admin (used only while there are no users) |
   | `PUBLIC_APP_URL` | the `https://` address from the Domains tab |
   | `TRUST_PROXY` | `1` (Traefik sits in front) |

4. **Domains**: add the host name with **Container Port 5000** and HTTPS on. No published port is needed.
5. **Volumes**: none for the app.
6. Deploy. The log ends with `DemoIQ listening on :5000`, and the container reports healthy once `/api/health` answers.

**Option B: Compose** (bundles Postgres): create a **Compose** service pointing at `docker-compose.yml`, set
`POSTGRES_PASSWORD` (`openssl rand -hex 24`) plus the variables above except `DATABASE_URL`, and add the domain on the
`app` service, port 5000. Postgres data stays in the `postgres_data` named volume. If host port 5000 is taken, set
`APP_PORT` to another one (the domain doesn't use it).

The `DATABASE_URL` user needs permission to create databases only when the database doesn't exist yet. With a
locked-down user, create the database once and DemoIQ does the rest.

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
server/    Express API: auth, admin (content, usage, users, settings, audit, doc sources), content, demos, startup bootstrap
server/docs/  Documentation sync: GitHub and website readers, text extraction, scheduler, search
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
| POST | `/api/rescue/ask` `{ question, product, ai }` | signed in; returns matching doc passages and, when an AI provider is set up and `ai` is true, a drafted answer whose `[n]` markers cite `docs[n-1]` |
| POST | `/api/admin/ai/test` | admin |
| GET | `/api/docs/search?q=&product=&limit=` | signed in; matched words in `snippet` are wrapped in `⟦ ⟧` |
| GET/POST | `/api/admin/docs/sources` · GET/PUT/DELETE `/api/admin/docs/sources/:id` | admin; a source's type can't change, and one can't be deleted mid-sync |
| POST · GET | `/api/admin/docs/sources/:id/sync` · `/api/admin/docs/sources/:id/pages?limit=` | admin; sync answers 202, or 409 if one is already running |

People are matched to ImpactIQ and CriteriaIQ by trimmed, lower-cased email, the same rule those apps use.
