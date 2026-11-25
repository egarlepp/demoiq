# DemoIQ

DemoIQ guides SEs and sales reps through a product demo: setup, discovery questions, step-by-step talk tracks, objection and competitor handling, and the wrap-up. It replaces the single-file "Demo Pilot" HTML tool with a hosted app whose content lives in a database that admins can edit.

It is built on the same stack as ImpactIQ and CriteriaIQ (React, Vite, Express 5, Drizzle, Postgres) and ships as a Docker Compose stack.

## Status

Steps 1 to 3 of 4 are done, and step 4 (integrations) is under way: 4a (Rescue Me answers from the docs) is in.

**Foundation (step 1):** the Postgres content library, starter content converted from the old HTML tool, email and password sign-in with `rep`, `se` and `admin` roles, encrypted settings, an audit log and Docker Compose.

**Guided demo (step 2):**
- **Setup:** pick the solution, then the component where there is one. Pains most relevant to the solution are listed first, roles are grouped, and both lists can be filtered. The prospect name is optional and personalises the talk track.
- **Discovery:** one question at a time. A live "demo focus" panel shows what each answer means for the demo.
- **Demo screen:**
  - Step list with time per step against target, plus an overall clock that ignores skipped steps.
  - Talk track, actions, key points, a check-in question and notes for each step.
  - Tools panel with Rescue Me (knowledge base search), objections, competitor cards (with "mentioned on the call"), and the discovery focus.
- **Search and shortcuts:** `Ctrl/Cmd+K` searches steps, objections, competitors and answers. Keyboard shortcuts: `→`/`←` move between steps, `S` skips, `/` opens Rescue Me, `N` goes to notes and `?` shows help.
- **Wrap-up:** what resonated, the next step agreed and notes, with a live summary to copy and a printable run sheet.
- **Saving:** every demo is saved as it runs, so a refresh or a closed laptop resumes where you were. Rescue Me questions that have no saved answer are kept with the demo so the team can fill the gaps.

**Admin console (step 3a)**, at `/admin` for admins:
- **Content:** edit solutions, demo steps, discovery questions, objections, competitor cards, Rescue Me answers, roles and pains. New items start as drafts, which only admins see (also in the demo flow, to preview them). Items can be published, unpublished, retired, reordered and marked as reviewed; "never reviewed" and anything not reviewed in 180 days is flagged.
- **History:** every change stores a full copy of the item. Any earlier version can be restored; restoring changes the content but not whether it is published. Starter content keeps its original as version 1 from its first edit.
- **Edits to published items go live on save.** There is no separate draft copy of a published item; version history is the rollback.
- **Usage:** demos started, completion rate and average length; the most-skipped steps, steps that run past their planned time, Rescue Me questions with no answer (with a shortcut to write one), agreed next steps and demos per presenter.
- **Users, integrations and audit log:** add users, change roles, disable accounts and reset passwords; save the AI, ImpactIQ and CriteriaIQ settings (keys stored encrypted); browse the audit log.

**Single sign-on (step 3b)**, under Admin → Integrations (the Okta and Entra ID cards). It follows the same rules as CriteriaIQ:
- Okta and Microsoft Entra ID over OpenID Connect (authorization code flow with PKCE, state and nonce, each used once). Entra is pinned to one tenant.
- Accounts are matched by the provider's user id (Okta `sub`, Entra `oid`), never by email. The email must be verified; Entra guest accounts are refused.
- Someone who already has a DemoIQ account confirms their DemoIQ password once to link it. Admins can unlink an identity on the Users page.
- Optional account creation on first sign-in, limited to listed email domains, with a group-to-role mapping (highest role wins) that can be re-applied at every sign-in. The last active admin is never demoted.
- Email and password sign-in stays on, so an admin can always get in. `SSO_DISABLE=true` turns single sign-on off from the server.
- The redirect URI shown in the Okta or Entra ID card is built from the address you opened DemoIQ on (as the proxy reports it). If users sign in at a different address, set `PUBLIC_APP_URL`.

**Documentation sources (step 3c)**, under Admin → Documentation sources. DemoIQ copies product documentation into Postgres and keeps it current, so Rescue Me can answer from it in step 4:
- **GitHub repositories**, like `netwrix/docs`: list the folders to copy (`docs/auditor/10.9`, `docs/kb/auditor`) and, optionally, a branch and an access token (stored encrypted; needed for private repositories and to raise GitHub's 60-requests-an-hour anonymous limit). Markdown and MDX files are read; unchanged files are recognised by their git hash and not downloaded again. Folders are listed one at a time, so very large repositories work as long as each listed folder has under about 100,000 files.
- **Websites**, including sites that gather docs for several solutions: DemoIQ reads the sitemap when there is one, otherwise follows links from the start page, and stays within the start page's folder or the URL prefixes you list. It honours robots.txt and `noindex`, sends a few requests at a time, and only fetches public addresses (redirects included), so a source can't be pointed at DemoIQ's own network.
- Each source has a page limit, a skip list, the solutions it covers (none means all), and a sync schedule (or manual only). The page shows the status, page count, last and next sync, and what the last sync did; "Sync now" runs one straight away.
- A page that fails to download keeps its last good copy. A page that is gone (deleted file, 404) is removed. If DemoIQ restarts mid-sync the run is marked interrupted and runs again at its next scheduled time.
- Search is Postgres full-text search over sections split at headings (headings count more than body text). "Try a search" on the page shows what Rescue Me will find.

**Rescue Me answers from the docs (step 4a).** When Rescue Me has no saved answer, it searches the synced documentation for the demo's solution. With an AI provider set up under Admin → Integrations (Anthropic, OpenAI or Azure OpenAI), it drafts a two-to-four-sentence answer from the best passages and links each claim to its page. Without one, it shows the matching passages.
- The AI answers only from the passages DemoIQ sends it, and says so when they don't cover the question. If nothing in the docs matches, no AI call is made and the safe response is shown.
- With a saved answer, Rescue Me shows it straight away plus up to three related doc pages, without an AI call.
- Anthropic defaults to `claude-opus-5-5` at low effort, so answers come back quickly, with Anthropic's server-side fallback switched on (a declined request is retried on a fallback model). Set "AI model" to use another model; for Azure OpenAI it is the deployment name.
- Each person can ask 20 questions a minute. "Test connection" on the Integrations page checks the saved settings with one tiny request.
- Questions are still saved with the demo, so the Usage page keeps showing the ones without a saved answer.

**Pause, step audit trail and expected outcome.**
- **Pause** (or press P) stops the demo clock and the step timer and locks the steps until you resume. The server times each pause, so a pause is counted right even if the page is closed. Paused time is left out of the demo's duration (summary, ImpactIQ notes, Usage averages); the summary says how often and how long the demo was paused.
- Every demo keeps a **timeline**: when it started, each step it moved to (and any step skipped on the way), each pause and resume, and how it ended. It's shown on the demo summary page (`GET /api/demos/:id/events`).
- Setup asks **what you expect the demo to lead to**, and you can pick as many as apply (POC or trial, deal close, another demo, technical deep dive, security review, proposal, executive briefing, RFP shortlist, expansion or renewal, education only, or your own words). The wrap-up shows them next to the next step you actually agreed, and the summary includes them.

**Icons, images and the Library.**
- Each solution and each demo step can have an **icon and icon colour**, chosen in the admin console by searching Lucide's icon set and picking a colour from the palette or any custom colour. A product can also have its own **logo or image** (PNG, JPEG, WebP or SVG, up to 150 KB), which is used instead of the icon.
- Solution icons show wherever a solution does: setup, the demo bar, wrap-up, the demo list, the run sheet, the Library and every solution dropdown in the admin console. Step icons show in the step list and step heading while demoing, and on the run sheet. The starter content comes with icons for every product and step.
- In the **Library**, each solution is a section whose header expands and collapses; all start collapsed, and "Expand all" opens them together.

**CriteriaIQ terms.** DemoIQ uses CriteriaIQ's names: what was a product is a **solution**, solutions are grouped by **solution type** (e.g. Netwrix Auditor), and the part of a type that one solution covers is its **component** (e.g. Entra ID). Setup shows the solution types, then the components when a type has more than one. The API and database keep their names (`products`, `productSlug`, `family`, `moduleLabel`), so integrations and saved demos are unaffected.

**Demos logged to the CRM through ImpactIQ (step 4b).** With ImpactIQ set up under Admin → Integrations, each finished demo is sent to ImpactIQ's Activity Log API (`POST /api/v1/activities/log`, ImpactIQ 1.481 or later).
- It lands as a **draft** activity on the presenter's ImpactIQ Activities list, matched by email, with the demo summary as its notes. The presenter links the opportunity and approves it in ImpactIQ, and ImpactIQ logs it to the CRM. Nothing reaches the CRM without that approval.
- The key is created by an ImpactIQ App Admin under My Settings → API Keys with the `activities:log` scope. "ImpactIQ activity type" defaults to `Demo`. "Test connection" checks the URL and key without logging anything.
- **Demo types come from ImpactIQ** (ImpactIQ 1.482 or later). Setup lists the presenter's Subtypes of the ImpactIQ activity type (e.g. Executive Demo, Technical Demo), as set up for their ImpactIQ team, under "Type of demo". The one picked is in the summary and sent as the activity's Subtype, so the two tools agree. The list is cached for five minutes per person; without ImpactIQ the question is hidden, and if ImpactIQ can't answer, setup says why and carries on.
- Finishing a demo never waits on ImpactIQ. The wrap-up page shows "Logged to ImpactIQ" with a link, or the reason it failed and a Try again button. The demo id is sent as ImpactIQ's `externalRef`, so a retry never logs a demo twice. A send cut short by a restart is marked failed for retry.

**POC requests in CriteriaIQ (step 4c).** With CriteriaIQ set up under Admin → Integrations, a demo that ends with "POC or trial" gets a **Request a POC in CriteriaIQ** form on its wrap-up page.
- The presenter picks the CriteriaIQ account (searched as they type, starting from the prospect name) and the solutions to evaluate (preselected when one matches the demo's product), sets the dates (two weeks out, for 30 days, by default), and gives the reasons (prefilled from the pain and what resonated) and the compelling event.
- DemoIQ files a CriteriaIQ **evaluation request** under the presenter's name, matched by email (`POST /api/v1/evaluation-requests`). CriteriaIQ tells the account's rep and engineer, and its team turns the request into a project. The page then links to the request.
- The key comes from CriteriaIQ under Admin › Integrations › API Keys, with the **Evaluation requests only (DemoIQ)** preset (scope `evaluation-requests:write`). "Test connection" checks the URL and key without creating anything.
- **Copy icons from CriteriaIQ** (Admin → Integrations → CriteriaIQ) gives DemoIQ's solutions and components the same picture they have in CriteriaIQ: the uploaded graphic when there is one, else the icon. Each DemoIQ solution is paired with the CriteriaIQ solution whose name matches best, and the admin can change any pair before copying. Every change is a version that can be restored. Needs CriteriaIQ 0.12.12 or later, which lets the DemoIQ key read solution graphics.
- **Import solutions from CriteriaIQ** (same card) brings CriteriaIQ's solutions and their components into DemoIQ. Each CriteriaIQ component becomes a DemoIQ component under its solution's name (the solution type), and a solution without components becomes a DemoIQ solution; all take the CriteriaIQ solution's graphic or icon, since CriteriaIQ components have none. Each item is suggested as the DemoIQ solution with the same name (or the only one whose name contains it), else "Add as new", and the admin can change or skip any. New ones are drafts with no demo steps; existing ones keep their name and tagline (an empty tagline takes the CriteriaIQ description). The link is saved (`products.criteriaiq_ref`), so importing again updates instead of adding copies. Needs a CriteriaIQ that lists components (the evaluation-requests options endpoint).
- Only the presenter can file it, once per demo. The demo id is sent as CriteriaIQ's `externalRef`, so a retry never files it twice. If CriteriaIQ refuses (an unknown requester, an inactive account), the form shows why and nothing changes.

**Demo Transcripts.** Under Admin → Integrations, an admin picks one call-transcript provider and enters its credentials. "Test connection" checks them without reading any call. DemoIQ doesn't read transcripts yet; this sets up the connection for that.
- **Gong**: an API access key and secret (Gong → Company settings → Ecosystem → API), and the API URL Gong shows for the account (blank means `https://api.gong.io`).
- **Kaia (Outreach)**: an Outreach OAuth app id and secret and a refresh token. Outreach issues a new refresh token on every use, so DemoIQ saves the new one each time.
- **Microsoft Teams**: an Entra ID app (tenant id, client id, secret) with the Microsoft Graph application permission `OnlineMeetingTranscript.Read.All` and admin consent. The test says if the permission is missing.

Still to come: the DemoIQ REST API and read-only MCP.

## Run with Docker

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

Nothing to configure first. Open http://localhost:5000: a new install shows **Set up DemoIQ**, where you create the first
admin. It asks for a setup code, which DemoIQ prints to its log so only someone with access to the server can claim a new
install:

```bash
docker compose logs app | grep '\[setup\]'
```

What the first start does, so there are no manual steps:

- **Database:** `docker-compose.yml` runs Postgres on a private network only DemoIQ can reach and sets `DATABASE_URL`.
  DemoIQ waits for it, creates the database if it's missing and applies migrations.
- **Secrets:** `SESSION_SECRET` and `ENCRYPTION_KEY` are generated once into the `app_data` volume (`/data/secrets.json`).
  An environment variable, when set, wins over the file.
- **First admin:** created on the setup screen. Once any user exists, setup is closed for good.
- **Content:** `seed/content.json` is imported when there is no content.

Restarts change none of these. Every setting is optional; `.env.example` lists them.

**Back up the `app_data` volume** (or set `ENCRYPTION_KEY` yourself and keep a copy). Without the key, the stored API keys
can't be decrypted. If it's lost, DemoIQ doesn't start with silently broken keys: it shows a page explaining how to put
the old key back, or to start over with `ACCEPT_NEW_ENCRYPTION_KEY=true` and enter the keys again.

**When something is wrong** (no database, a bad setting, an unwritable data folder), DemoIQ doesn't exit and restart in a
loop. It serves a page on its port saying what's wrong and how to fix it, and `/api/health` answers 503. When the
database is merely not reachable yet, it keeps retrying every 30 seconds.

Persona groups and the pain-to-product mapping in `scripts/starter-taxonomy.ts` are a first guess (the old tool had neither). Admins can correct them under Admin → Roles and Admin → Pains.

## Deploy on Dokploy

The only thing to enter is the domain.

1. In a project, **Create Service → Compose**. Point it at this repository (branch `main`), **Compose Path**
   `./docker-compose.yml`. Leave **Environment** empty.
2. **Domains → Add Domain**: service `app`, your host name, **Container Port 5000**, HTTPS on (Let's Encrypt).
3. **Deploy.** The first build takes a few minutes. When the `app` log shows `DemoIQ listening on :5000`, open the domain.
4. Copy the setup code from the `app` log (the line starting with `[setup]`), then create the first admin.

DemoIQ takes its public address from the domain Traefik forwards (`TRUST_PROXY` defaults to 1, which fits Dokploy), so
`PUBLIC_APP_URL` isn't needed unless users reach DemoIQ at another address. Postgres data stays in the `postgres_data`
volume and the generated keys in `app_data`; Dokploy keeps both across redeploys. Back up `app_data`, or set
`ENCRYPTION_KEY` under Environment and keep a copy.

To use a Postgres you already run (a Dokploy database, say), set `DATABASE_URL` under Environment; the bundled one then
sits unused, or remove it from your copy of the compose file. The `DATABASE_URL` user needs permission to create
databases only when the database doesn't exist yet.

**Without Compose** (an Application with the Dockerfile build): set `DATABASE_URL`, add a volume mounted at `/data` (or
set `SESSION_SECRET` and `ENCRYPTION_KEY`), and add the domain on port 5000.

A one-click Dokploy template isn't offered yet: templates deploy a ready-made image, and DemoIQ doesn't publish one to a
registry. The Compose service above builds it from the repository instead.

## Develop

```bash
npm install
export DATABASE_URL=postgres://demoiq:demoiq@localhost:5432/demoiq
npm run dev               # API on :5000; secrets go to ./data, the setup code to the console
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
server/    Express API: auth, admin (content, usage, users, settings, audit, doc sources), content, demos, first-run setup and the startup error page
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
| GET | `/api/demos/demo-types` | signed in; `{ source: "impactiq" \| null, types, note }`, the presenter's ImpactIQ Demo Subtypes |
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
