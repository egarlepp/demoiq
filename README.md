# DemoIQ

> **This project is no longer actively developed.** It is published as-is, free to use, fork and change under the
> [MIT License](LICENSE). Issues and pull requests may not get a response. If you build on it, fork it.

DemoIQ is a self-hosted web app that guides sales engineers and sales reps through a live product demo: setup,
discovery questions, step-by-step talk tracks, objection and competitor handling, a "Rescue Me" answer search, and
the wrap-up. Content lives in Postgres and admins edit it in the browser, so a team can keep its demo playbook in one
place.

It ships with **no product content**. A new install contains only a starter list of buyer **roles** (CISO, IT Director,
Compliance Officer and so on). You add your own products, demo steps, discovery questions, objections, competitor
cards, pains and Rescue Me answers under **Admin → Content**.

Stack: React 19, Vite, Tailwind CSS 4, Express 5, Drizzle ORM, Postgres, zod 4, vitest. Runs as a Docker Compose stack.

## Features

**Running a demo**
- **Setup:** pick one or more products (grouped by product family, then component), the meeting length (30, 60, 90 or
  120 minutes), who is on the call, the main pain and what you expect the demo to lead to. The demo plan is trimmed to
  fit the meeting, optional steps first.
- **Discovery:** one question at a time, with a live "demo focus" panel showing what each answer means for the demo.
- **Demo screen:** step list with time per step against target, talk track, actions, key points, a check-in question
  and notes per step; a tools panel with Rescue Me, objections, competitor cards and the discovery focus. Pause stops
  every clock. `Ctrl/Cmd+K` searches everything; `→`/`←` move between steps, `S` skips, `P` pauses, `/` opens Rescue Me,
  `?` shows all shortcuts.
- **Wrap-up:** what resonated, the next step agreed and notes, with a summary to copy, a printable run sheet and a
  timeline of the demo.
- Every demo is saved as it runs, so a refresh or a closed laptop resumes where you were.

**Admin console** (`/admin`, admins only)
- **Content:** products, demo steps, discovery questions, objections, competitor cards, Rescue Me answers, roles and
  pains. Items start as drafts, can be published, retired, reordered and marked reviewed, and every change is versioned
  and restorable. Products and steps can have a Lucide icon and colour, or their own image.
- **Usage:** demos started, completion rate, average length, most-skipped steps, steps that overrun, unanswered Rescue
  Me questions and demos per presenter.
- **Users:** email and password accounts with `rep`, `se` and `admin` roles; disable accounts and reset passwords.
- **Audit log** of every admin action.

**Integrations** (Admin → Integrations, all optional, keys stored AES-256-GCM encrypted)
- **Single sign-on:** Okta and Microsoft Entra ID over OpenID Connect (PKCE, state and nonce), with optional account
  creation limited to listed email domains and a group-to-role mapping. Email and password sign-in always stays on.
- **Documentation sources:** copy Markdown docs from GitHub repositories or crawl documentation websites into Postgres
  full-text search, on a schedule.
- **AI answers for Rescue Me:** with Anthropic, OpenAI or Azure OpenAI set up, Rescue Me drafts a short answer from the
  matching doc passages and cites each page. Without a provider it shows the passages.
- **CriteriaIQ:** file a POC request from the wrap-up page, import products and copy their icons from a
  [CriteriaIQ](https://github.com/egarlepp/criteriaiq) install.
- **Demo transcripts:** store and test credentials for Gong, Kaia (Outreach) or Microsoft Teams. DemoIQ does not read
  transcripts yet; only the connection is set up.

## Run with Docker

Requirements: Docker with Compose.

```bash
git clone https://github.com/egarlepp/demoiq.git
cd demoiq
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

Open http://localhost:5000. A new install shows **Set up DemoIQ**, where you create the first admin. It asks for a
setup code, which DemoIQ prints to its log so only someone with access to the server can claim the install:

```bash
docker compose logs app | grep '\[setup\]'
```

Then add your content under **Admin → Content**: start with a product, then its demo steps and discovery questions.
Only published items appear in the demo flow.

What the first start does for you:

- **Database:** `docker-compose.yml` runs Postgres on a private network only DemoIQ can reach. DemoIQ waits for it,
  creates the database if needed and applies the migrations in `migrations/`.
- **Secrets:** `SESSION_SECRET` and `ENCRYPTION_KEY` are generated once into the `app_data` volume
  (`/data/secrets.json`). An environment variable, when set, wins over the file.
- **Starter roles:** `seed/content.json` (roles only) is loaded into an empty database. Set `SEED_ON_FIRST_START=false`
  to skip it.

Every setting is optional; `.env.example` lists them all.

**Back up the `app_data` volume**, or set `ENCRYPTION_KEY` yourself and keep a copy. Without the key the stored API keys
can't be decrypted. If it is lost, DemoIQ shows a page explaining how to restore it, or to start over with
`ACCEPT_NEW_ENCRYPTION_KEY=true` and enter the keys again.

When something is wrong at startup (no database, a bad setting, an unwritable data folder), DemoIQ serves a page on its
port explaining what to fix instead of restarting in a loop, and `/api/health` answers 503.

### Behind a reverse proxy

`docker-compose.yml` on its own publishes no port; it expects a proxy such as Traefik, Caddy or nginx to route a domain
to the `app` service on port 5000. `TRUST_PROXY` defaults to 1 (one proxy in front). On Dokploy or Coolify, create a
Compose service from this repository and add a domain on service `app`, port 5000.

To use an existing Postgres (16 or newer), set `DATABASE_URL` and remove the `postgres` service from your copy of the
compose file.

## Develop

Requirements: Node 22.19 or later (the Docker image uses Node 24) and a Postgres you can reach.

```bash
npm install
export DATABASE_URL=postgres://demoiq:demoiq@localhost:5432/demoiq
npm run dev               # API on :5000; secrets go to ./data, the setup code to the console
npx vite                  # client on :5173, proxies /api to :5000
```

| Command | What it does |
|---|---|
| `npm run check` | Type check |
| `npm test` | Unit tests. Set `TEST_DATABASE_URL` to a disposable database to also run the API tests (its `public` schema is dropped) |
| `npm run build` | Client bundle to `dist/public`, server bundle to `dist/server` |
| `npm run db:generate` | Generate a migration after changing `shared/schema.ts` |
| `npm run content:import -- [file.json]` | Load a content file in the `shared/seed-content.ts` format. Additive: existing rows are never overwritten |

`server/test-fixtures/content.json` is a complete example content file (generic "Acme" products) that the API tests use.
Load it into a development database with `npm run content:import -- server/test-fixtures/content.json` to try the demo
flow without writing content first.

## Layout

```
client/            React app (Vite, Tailwind 4, TanStack Query, wouter)
client/src/admin/  Admin console screens
server/            Express API: auth and SSO, admin, content, demos, Rescue Me, first-run setup, startup error page
server/docs/       Documentation sync: GitHub and website readers, text extraction, scheduler, search
server/integrations/  CriteriaIQ and call-transcript clients
shared/            Drizzle schema, roles, settings registry, content formats, changelog
seed/              Starter content: roles only
migrations/        Drizzle SQL migrations, applied at startup
scripts/           Release check (version bump and changelog)
```

## API

Every response is `{ data, error }`. Everything except health, sign-in and SSO needs a signed-in session.

| Method | Path | Who |
|---|---|---|
| GET | `/api/health` | anyone |
| POST | `/api/auth/login`, `/api/auth/logout` · GET `/api/auth/me` | anyone |
| GET | `/api/content/catalog`, `/api/content/products/:slug`, `/api/content/plan?products=&minutes=`, `/api/content/kb?product=` | signed in |
| GET/POST | `/api/demos` · GET/PATCH `/api/demos/:id` · POST `/api/demos/:id/complete`, `/api/demos/:id/abandon` · GET `/api/demos/:id/events` | signed in; only the presenter can change a demo, admins can read any |
| POST | `/api/rescue/ask` `{ question, product, ai }` | signed in |
| GET | `/api/docs/search?q=&product=&limit=` | signed in |
| GET/POST/PATCH | `/api/admin/users[/:id]` | admin |
| GET/PUT | `/api/admin/settings[/:key]` | admin |
| GET | `/api/admin/audit?limit=` · `/api/admin/insights?days=&product=` | admin |
| GET/POST | `/api/admin/content/:type` · GET/PUT `/api/admin/content/:type/:key` | admin; types: product, step, discovery, objection, competitor, kb, persona, pain |
| POST | `/api/admin/content/:type/:key/status`, `.../reviewed`, `/api/admin/content/:type/reorder` | admin |
| GET/POST | `/api/admin/content/:type/:key/versions` · POST `.../versions/:version/restore` | admin |
| GET · PUT · POST | `/api/admin/sso` · `/api/admin/sso/:provider` · `/api/admin/sso/:provider/test` | admin; provider is `okta` or `azure` |
| GET | `/api/auth/sso/status` · `/api/auth/sso/:provider/login` · `/api/auth/sso/:provider/callback` | anyone |
| GET/POST | `/api/admin/docs/sources` · GET/PUT/DELETE `/api/admin/docs/sources/:id` · POST `.../sync` | admin |
| POST | `/api/admin/ai/test` | admin |

## Security

Passwords are hashed with scrypt, sessions are server-side in Postgres, API keys and client secrets are encrypted at
rest, and outbound fetches for documentation sources only reach public addresses. Because the project isn't
maintained, review it and keep dependencies up to date (`npm audit`) before exposing an install to the internet.

## License

[MIT](LICENSE). Product names in the example content (`server/test-fixtures/content.json`) are fictional.
