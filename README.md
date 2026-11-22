# DemoIQ

DemoIQ guides SEs and sales reps through a product demo: setup, discovery questions, step-by-step talk tracks, objection and competitor handling, and the wrap-up. It replaces the single-file "Demo Pilot" HTML tool with a hosted app whose content lives in a database that admins can edit.

It is built on the same stack as ImpactIQ and CriteriaIQ (React, Vite, Express 5, Drizzle, Postgres) and ships as a Docker Compose stack.

## Status

Step 1 of 4: foundation. This step covers:

- Postgres schema for the content library: products and modules, demo steps, discovery questions, objections, competitor cards, Rescue Me KB, personas and pains
- The original HTML tool's content, converted to `seed/content.json` and loaded into an empty database on first start
- Email and password sign-in with `rep`, `se` and `admin` roles, server-side sessions and an append-only audit log
- Admin API for users, settings (API keys stored AES-256-GCM encrypted) and the audit log
- A read-only content API and a content library page with light, dark and system themes

The next steps are the UI/UX rebuild and guided demo screen, the admin console, and the integrations: AI provider, ImpactIQ, CriteriaIQ, and documentation sources (GitHub repos and documentation sites). Okta or Entra ID sign-in comes with the admin console step.

## Run with Docker

```bash
cp .env.example .env      # fill in POSTGRES_PASSWORD, SESSION_SECRET, ENCRYPTION_KEY and the BOOTSTRAP_ADMIN_* values
docker compose up -d --build
```

Open http://localhost:5000 and sign in as the bootstrap admin. On startup DemoIQ applies database migrations, creates the bootstrap admin when there are no users, and imports `seed/content.json` when there is no content. Restarts change none of these.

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
server/    Express API: auth, admin, content, startup bootstrap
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
| GET/POST/PATCH | `/api/admin/users[/:id]` | admin |
| GET/PUT | `/api/admin/settings[/:key]` | admin |
| GET | `/api/admin/audit?limit=` | admin |

People are matched to ImpactIQ and CriteriaIQ by trimmed, lower-cased email, the same rule those apps use.
