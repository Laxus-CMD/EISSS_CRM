# EISSS CRM

One web app on one database for CRM, accounting, operations and HR. Data lives here and is edited here. It is not an integration dashboard.

> Status: **Phase 2 (CRM)** on top of the Phase 1 foundation. Leads with conversion, deals on a pipeline board with editable stages, activities and follow-ups, CSV import of accounts and contacts, and Customer 360 with deals and activities. Accounting, operations and HR modules come in later phases. Everything in this build uses fake data.

## Fresh clone

### 1. Node

Node **22.18 or newer** (24 recommended). The API runs its `.ts` files directly through Node's type stripping, so there is no server build step.

```bash
node --version   # v22.18.0 or later
npm install
```

### 2. Environment variables

Copy the example and fill in what you need. Every value has a safe development default, so the only one you must set for local work is `DEV_SEED_PASSWORD`.

```bash
cp .env.server.example .env.server.local
```

| Variable | Default | What it does |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` turns on secure cookies, HTTPS and HSTS, and refuses PGlite and seeding |
| `PORT` | `8787` | API port |
| `DATABASE_URL` | `.data/pglite` | A `postgres://` URL, or a folder for the embedded PGlite database |
| `APP_ORIGIN` | `http://localhost:5173` | Origins allowed to make state-changing requests (CSRF check) |
| `SESSION_IDLE_HOURS` | `8` | A session ends after this long without a request |
| `SESSION_TTL_HOURS` | `72` | A session ends this long after sign-in, whatever happens |
| `SCRYPT_N` | `131072` | Password hashing cost |
| `COMPANY_TIMEZONE` | `UTC` | IANA zone that decides "today" and "this week" for due work |
| `DEV_SEED_PASSWORD` | none | Development only. The password for every seeded fake user, 12+ characters |
| `TEST_DATABASE_URL` | none | A throwaway Postgres database for `npm run test:pg` |

`.env.server.local` is git-ignored. Never commit real values. In production, set variables on the host instead of using a file.

### 3. Database

Locally nothing needs installing. Leave `DATABASE_URL` unset and the API uses PGlite (Postgres compiled to WebAssembly) in `.data/pglite`. Delete that folder to start over. PGlite allows one process at a time, so stop `dev:api` before running a `db:*` command.

To use a real Postgres instead, set `DATABASE_URL=postgres://user:password@localhost:5432/eisss_crm` in `.env.server.local`. PostgreSQL 15 or newer.

### 4. Migrations

Numbered SQL files in `server/migrations/` run once each, in order, in a transaction. The API runs pending ones on start. To run them yourself:

```bash
npm run db:migrate
```

Never edit a migration that has run anywhere. Add a new one.

### 5. Development-only seed

```bash
npm run db:seed
```

This creates one fake user per role (plus a second rep in another team and a leaver whose login is still on) at the reserved `.test` domain, all with the password from `DEV_SEED_PASSWORD`. It also adds sample departments, a reporting tree, accounts, contacts, leads, deals (some with no amount, one won, one lost) and follow-ups. Every sample row is marked `is_sample` and shows a **Sample** label in the app. It runs once and refuses to run in production.

| Email | Roles |
| --- | --- |
| `employee@eisss.test` | Employee |
| `sales.rep@eisss.test` | Sales rep |
| `sales.rep.east@eisss.test` | Sales rep, in another team |
| `sales.manager@eisss.test` | Sales manager |
| `director@eisss.test` | Director |
| `finance.staff@eisss.test` | Finance staff |
| `finance.approver@eisss.test` | Finance approver |
| `operations@eisss.test` | Operations |
| `hr@eisss.test` | HR |
| `leadership@eisss.test` | Leadership |
| `admin@eisss.test` | Admin |
| `former.rep@eisss.test` | Sales rep, marked inactive by HR, login still on |

For a real first admin, use `ADMIN_EMAIL=… ADMIN_NAME=… ADMIN_PASSWORD=… npm run db:create-admin`.

### 6. Run it

```bash
npm run dev:api   # API on http://127.0.0.1:8787
npm run dev       # app on http://localhost:5173, which proxies /api to the API
```

### 7. Verify

| Command | What it checks |
| --- | --- |
| `npm run lint` | Oxlint |
| `npm run test:run` | All tests once: pure rules, UI, and the real API on in-memory PGlite |
| `npm run build` | Type-check everything, build the app, and fail if a secret would be published |
| `npm run check` | All three, as CI runs them |
| `npm run test:pg` | The server tests again on real PostgreSQL. Needs `TEST_DATABASE_URL` pointing at an empty throwaway database: its schema is dropped |

CI (`.github/workflows/ci.yml`) runs `check` on PGlite and `test:pg` against a PostgreSQL 17 service container.

## Before real data goes in

Not done in Phase 1, and required first: automatic backups with a restore that has actually been tested, an accountant's sign-off on tax and invoicing rules, and production hosting with TLS. See [docs/backend.md](docs/backend.md).

## Project structure

```
server/
  access/      Row rules as SQL (one place for lists, detail, search and counts)
  auth/        Sign-in provider interface, email and password, auth routes
  core/        users, accounts, contacts, employees, audit, search, overview
  migrations/  Numbered SQL
  seed/        Development-only fake users and sample records
  test/        API test harness (PGlite or Postgres)
shared/        Roles and capabilities, due-date rules: pure code used by both sides
src/
  app/         Shell: sidebar and bottom tab bar, search, save status, Overview
  components/  Shared UI parts
  features/    accounts (with Customer 360), employees, admin, auth, overview
  lib/ store/  Helpers and Zustand stores (UI state only)
docs/          Decisions, architecture, backend and the permission matrix
```

## License

MIT. Parts come from [College Hub](https://github.com/Laxus-CMD/Laxed-College-Hub), also MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
