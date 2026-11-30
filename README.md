# LAXUS CRM

One web app on one database for CRM, accounting, operations and HR. Data lives here and is edited here. It is not an integration dashboard.

> Status: **Phase 3 (accounting) is built and uses synthetic data only.** Phase 1 (foundation) and Phase 2 (CRM) are done. Operations (Phase 4), HR (Phase 5) and switch-over tools (Phase 6) are not started. Accounting is not ready for real use: the accountant's answers are still open, see [docs/build-plan.md](docs/build-plan.md). Everything in this build uses fake data.

## What it does

- **CRM:** accounts (customers and suppliers), contacts, leads with conversion, deals on a pipeline board with editable stages, activities and follow-ups, CSV import of accounts and contacts, and search.
- **Customer 360:** the account with its deals and activities. It also shows invoices, payments received and the balance as of today, across every legal entity, for people who may read receivables.
- **Overview:** work due today, plus collections (unpaid invoices by due date) and bills due, with an urgent action when any are overdue.
- **Accounting:** one screen per legal entity with these tabs.
  - Periods: add the next month, close a period.
  - Journals: post a manual journal, reverse it in full.
  - Documents: invoices, receipts, bills, expenses and bill payments. Create, approve, post and void. A voided document keeps its number.
  - Chart of accounts, tax rates and posting mappings: editable settings, with dated rows.
  - Reports: trial balance, general ledger, profit and loss, balance sheet, and receivables and payables aging. Each is a table with exact totals.
  - Invoice export as JSON or CSV. It is labeled not the official tax office format.
- **People:** employees, departments, a reporting tree, users, roles and an append-only audit log.
- Accounting amounts are PHP in whole centavos. The server works out tax and journals. The client never sends them.

## Live demo

A read-only demo build runs without a server on GitHub Pages, at `https://<user>.github.io/<repository>/` once Pages is switched on for the repository (Settings, Pages, source GitHub Actions). It opens on a sign-in screen with two accounts, `admin` and `demo` (a gate on a static site, not security; see docs/demo-sign-in.md). The browser answers the API itself from invented data, so nothing is stored or sent anywhere. Every write is refused with a note, and a bar at the top says so. The bar also switches role, to show what each role may see.

To build and preview it locally:

```bash
npm run build:demo
npx vite preview --mode demo
```

The site is written to `dist-demo`. The normal `npm run build` never contains the demo code.

## Roles

Ten roles. A person can hold several and gets the widest right of any. The full matrix is in [docs/permissions.md](docs/permissions.md).

| Role | In short |
| --- | --- |
| Employee | Own profile |
| Sales rep | Own leads, accounts and deals. Sees invoice status for own accounts |
| Sales manager | The same for the team. Imports CSV and manages deal stages |
| Director | Reads every account and reassigns owners |
| Finance staff | Reads accounting. Posts journals, creates and posts documents. Cannot approve or change settings |
| Finance approver | Reads accounting. Approves documents, reverses journals, closes periods, voids posted documents and edits the chart, tax rates and mappings |
| Operations | Reads accounts. Items and stock come in Phase 4 |
| HR | Employees and departments |
| Leadership | Reads company-wide records and accounting. Never edits |
| Admin | Users, roles, audit log, deal stages and CSV import. Reads no business data unless another role gives it |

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

To use a real Postgres instead, set `DATABASE_URL=postgres://user:password@localhost:5432/laxus_crm` in `.env.server.local`. PostgreSQL 15 or newer.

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

This creates one fake user per role (plus a second rep in another team and a leaver whose login is still on) at the reserved `.test` domain, all with the password from `DEV_SEED_PASSWORD`. It also adds sample departments, a reporting tree, accounts, contacts, leads, deals (some with no amount, one won, one lost) and follow-ups. It also adds one synthetic legal entity with fixture accounts, a tax rate coded SYNTHETIC-NOT-REAL, posting mappings and a period. Every sample row is marked `is_sample` and shows a **Sample** label in the app. It runs once and refuses to run in production.

| Email | Roles |
| --- | --- |
| `employee@laxus.test` | Employee |
| `sales.rep@laxus.test` | Sales rep |
| `sales.rep.east@laxus.test` | Sales rep, in another team |
| `sales.manager@laxus.test` | Sales manager |
| `director@laxus.test` | Director |
| `finance.staff@laxus.test` | Finance staff |
| `finance.approver@laxus.test` | Finance approver |
| `operations@laxus.test` | Operations |
| `hr@laxus.test` | HR |
| `leadership@laxus.test` | Leadership |
| `admin@laxus.test` | Admin |
| `former.rep@laxus.test` | Sales rep, marked inactive by HR, login still on |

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

CI (`.github/workflows/ci.yml`) runs `check` on PGlite and `test:pg` against a PostgreSQL 17 service container. [docs/postgres-checks.md](docs/postgres-checks.md) lists what only the second run proves.

## Before real data goes in

Not done, and required first: automatic backups with a restore that has actually been tested, an accountant's sign-off on tax, rounding, mappings and invoicing rules, the tax office export format, and production hosting with TLS. Documents can only be created on the synthetic sample entity for now. See [docs/backend.md](docs/backend.md) and the open questions in [docs/build-plan.md](docs/build-plan.md).

## Project structure

```
server/
  access/      Row rules as SQL (one place for lists, detail, search and counts)
  accounting/  Ledger, documents, reports, settings, receivables and invoice export
  auth/        Sign-in provider interface, email and password, auth routes
  core/        users, accounts, contacts, employees, audit, search, overview
  migrations/  Numbered SQL
  seed/        Development-only fake users and sample records
  test/        API test harness (PGlite or Postgres)
shared/        Roles and capabilities, due-date rules: pure code used by both sides
src/
  app/         Shell: sidebar and bottom tab bar, search, save status, Overview
  components/  Shared UI parts
  features/    accounting, accounts (with Customer 360), crm, employees, admin, auth, overview
  lib/ store/  Helpers and Zustand stores (UI state only)
docs/          Decisions, architecture, backend, permissions, build plan and accounting changelog
```

## License

MIT. Parts come from [College Hub](https://github.com/Laxus-CMD/Laxed-College-Hub), also MIT. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
