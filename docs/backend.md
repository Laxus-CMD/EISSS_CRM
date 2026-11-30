# Backend

Express 5, Helmet and strict Zod schemas on PostgreSQL 15+ (PGlite for local work and tests). Node runs the TypeScript directly.

## Security

- **Passwords:** scrypt (N=2^17, r=8, p=1, 64-byte key, 16-byte salt), stored as `scrypt$N$r$p$salt$hash`, upgraded on sign-in when the cost rises. 12 to 128 characters, a short block list, no composition rules. Unknown emails still run scrypt so timing does not reveal them. Ten failures in a row lock sign-in for 15 minutes. Wrong password, unknown email and turned-off access all get the same message.
- **Sessions:** see [decisions.md](decisions.md). Sign-out, sign out everywhere, password change (other devices), password reset and turning off access all delete sessions.
- **Rate limits:** sign-in per IP (30 per 15 minutes) and per email (10 per 15 minutes), stored in the database so every instance shares them.
- **Input:** every body goes through a strict schema, so unknown keys such as `"role": "admin"` get 400. Bodies are capped at 32 KB. All SQL is parameterized; column names in updates come from code maps, never from input.
- **Headers:** `default-src 'none'` CSP, `nosniff`, no `X-Powered-By`, `Cache-Control: no-store`, HSTS in production.
- **Logs:** request logs keep method, path, status and time only. Postgres error details (which can hold row data) are stripped before logging.
- **Secrets:** none in code. `npm run build` fails if the bundle holds a secret or a private env value, and a test scans every tracked file.

## Documents

- **Void:** `POST /api/accounting/entities/:id/documents/:docId/void` takes a request ID, the version, a void date and a reason. A posted document is reversed by an internal call to the ledger, and the public journal reversal refuses a document journal with 409. The document keeps its row and number. Migration 009 adds the void columns and the guard trigger allows only the void transition.
- **Paging:** `GET /documents` takes `kind`, `status`, `account`, `limit` (1 to 500, default 200) and `offset` (up to 100000) and returns `{ documents, total }`, newest first. Rows leave out the items. `GET /documents/:id` returns the full document. One WHERE builder serves the list and its count.
- **Invoice export:** `GET /documents/:id/export?format=json|csv` (default json) and `GET /documents/export?kind=invoice&from=&through=&format=` (posted and voided invoices, so number gaps are explained, in list order; at most 1000 documents and 20000 item rows, 400 above that; compact JSON). A draft or never posted invoice answers 409; a voided posted one exports with status voided and a void block. Every file carries `format: "laxus-invoice-export-v0"`, `official: false` and the notice "Not the official tax office format. The tax office format is not confirmed yet." (the sample entity adds a synthetic data notice). Amounts are exact centavo strings plus a peso string, currency PHP. CSV is UTF-8 with a byte order mark and CRLF, one row per item, the notice is the first column of every row, and a cell starting with `=`, `+`, `-`, `@`, tab or CR gets an apostrophe in front. File names are fixed, with `Content-Disposition: attachment`. The audit entry records format, count, entity and IP.
- **Aging:** `GET /reports/receivables-aging` and `payables-aging` take `through` and return `{ state, asOf, rows, documentCount, totals, grandTotalMinor, byAccount }`. Open amounts are bigint sums in SQL as of the date, with void dates and settlements handled as in decisions. Amounts are text.
- **Status** is worked out in SQL: draft, awaiting_approval, approved, posted or voided.
- **Locks:** document first, then the settlement query, then the journal. The number counter is never touched by a void.

## Tables

| Table | Purpose |
| --- | --- |
| `roles`, `user_roles` | Ten roles; a user can hold several |
| `users` | Logins: email (unique, case-insensitive), name, password hash, active flag, version |
| `sessions` | SHA-256 of each token, with idle and absolute expiry |
| `rate_limits` | Hashed limiter keys |
| `audit_log` | Append-only: actor, action, target type and id, changes, IP, time |
| `departments` | Names, unique among open ones |
| `employees` | Name, work email, department, job title, manager, status, linked login. A trigger refuses manager loops |
| `accounts` | Companies: customer and/or supplier flags, owner, contact details, notes, archive, version |
| `contacts` | People at an account, archive, version |
| `items` | Goods and services: unique lower(SKU) including archived, unit, tracks_stock (goods only), sale price in centavos or null, reorder level in thousandths or null, PHP, archive, version, is_sample (migration 011) |
| `operations_counters` | One row per kind (quote, sales_order, purchase_order, goods_receipt): last number given, same upsert as the document counters (migration 012) |
| `quotes` | Account, optional deal, request id and hash (unique with creator), status draft, sent, accepted, rejected or cancelled, number (null until sent), valid until, memo, version, is_sample. Triggers: after draft only status moves, a send needs a number and a line, DELETE and TRUNCATE refused (migration 012) |
| `quote_lines` | Line number 1 to 50, optional item, description, quantity in thousandths, unit price and line total in centavos. The database checks total times 1000 equals quantity times price, so nothing is rounded. A trigger lets lines change only while the quote is a draft (migration 012) |
| `sales_orders` | Account, optional deal, optional quote (unique), request id and hash (unique with creator), status draft, confirmed or cancelled, number (null until confirmed), order date, memo, invoice entity and invoice document (unique, set together once, only on a confirmed order), version, is_sample. Triggers: insert only as a draft at version 1, drafts edit deal, date and memo, confirm needs a line and the counter's number, a confirmed order is frozen except the invoice link, an invoiced order cannot be cancelled, no DELETE or TRUNCATE (migration 013) |
| `sales_order_lines` | Same shape and exact total check as `quote_lines`, a snapshot of the quote or entered directly. A trigger lets lines change only while the parent is a draft |
| `purchase_orders` | Supplier account, request id and hash (unique with creator), status draft, submitted, approved, rejected or cancelled, number (null until submitted), order date, expected date, memo, submitter and time, decision maker and time, reject reason, version, is_sample. CHECKs: the decider differs from the creator and the submitter, and the decision columns match the status. Triggers allow only dates and memo on a draft, the submit (number must equal the counter, at least one line, total above zero), a decision, and cancel. No delete or truncate (migration 014) |
| `purchase_order_lines` | Same shape and exact total check as `quote_lines`. The price is the agreed supplier price. A trigger lets lines change only while the parent is a draft |
| `goods_receipts` | PO, number (unique, equal to the counter at insert, kind goods_receipt), received on, receiver, memo, supplier invoice reference (1 to 100), request id and hash (unique with receiver), bill entity and bill document (unique, both null or both set), version, is_sample. Triggers: a new receipt needs an approved PO, a date not before the PO date and not past UTC today plus one, and the counter number. After insert only the bill link may change, once, from null, with a version bump. No delete or truncate (migration 016) |
| `goods_receipt_lines` | Receipt, line number, PO line, quantity in thousandths (above zero, at most 1e12), unique per receipt and PO line. The insert trigger locks the PO line FOR UPDATE, requires the line to belong to the receipt's approved PO and keeps the sum received at or below the ordered quantity. Lines cannot change, delete or truncate. Migration 016 also adds the foreign key from `stock_movements.receipt_line_id` and replaces the PO guard so a PO with a receipt cannot be cancelled |
| `projects` | Code (1 to 40, unique ignoring case, archived projects keep theirs), name, optional account, status active, on_hold or closed, optional start and end dates (end not before start), budget in centavos (NULL means no budget set, never zero, at most 1e14), currency PHP, memo, version, archive, created_by, is_sample. Triggers: no DELETE or TRUNCATE, a new row starts at version 1, every change raises the version by one (migration 017) |
| `purchase_orders.project_id` | Optional project. Editable only while the PO is a draft: migration 017 replaces the 016 guard function with every branch unchanged and `project_id` added to the draft-editable columns, so it is frozen from submit. A second trigger lets a new or changed link point only at an active, unarchived project (read FOR SHARE). An unchanged link is kept after the project closes |
| `project_documents` | Append-only tag: document (primary key, so one project per document), project, entity, tagger, time, source (manual or po_receipt). The insert trigger takes the document FOR SHARE and requires kind bill or expense, a matching entity, no journal (not posted) and not voided, then takes the project FOR SHARE and requires it active and unarchived for source manual (a po_receipt tag, from billing a PO receipt, needs only an existing project). UPDATE, DELETE and TRUNCATE are refused (migration 018). This is the one place operations reads an accounting table, and it is a database constraint (see decisions.md) |
| `stock_movements` | Append-only log: item, kind receipt, issue or adjustment, signed non-zero quantity in thousandths (at most 1e12 either way), date, reason (1 to 200, required except for receipts), receipt line id (unique, foreign key to `goods_receipt_lines` since migration 016), request id and hash (unique with creator). CHECKs on the sign per kind. Triggers: no UPDATE, DELETE or TRUNCATE. Insert guard: the item tracks stock (read FOR SHARE), the date is at most one day past the UTC date (the service enforces the exact company date), and on hand stays at or above zero under the per-item advisory lock (namespace 30203). Another trigger on `items` freezes `tracks_stock` and `uom` once a movement exists. No value or cost column. On hand is a computed sum (migration 015) |

`employee_subtree(id)` returns everyone below an employee. Team scopes use it.

## PostgreSQL versus PGlite

One migration chain serves both. Tests use in-memory PGlite by default. `npm run test:pg` (and the CI `postgres` job) runs the same server tests on real PostgreSQL, one file at a time, after dropping the schema.

What PGlite alone cannot prove, and what the Postgres run adds (the skipped tests are listed by file in [postgres-checks.md](postgres-checks.md)):

| Behavior | PGlite | PostgreSQL run |
| --- | --- | --- |
| Two saves from one version cannot both win | Proven, but requests run one after another | Truly parallel requests (5 at once on a user, 4 on an account) |
| Advisory lock on manager changes, `FOR UPDATE` on admin guards | Runs, but nothing contends | Contention is real |
| Audit trigger blocks UPDATE, DELETE, TRUNCATE | Proven | Proven |
| Revoking UPDATE and DELETE on `audit_log` from the app role | Cannot test (runs as superuser) | Not tested yet: needs a separate app role, set up at deploy |
| Pooling, timeouts, TLS (`sslmode`), collation and ILIKE on the host's locale, query plans | Not covered | Partly (default container locale only) |

## Before real data

1. Managed Postgres with daily snapshots and point-in-time recovery, plus independent encrypted dumps.
2. A restore drill into staging, then sign in and check the audit log. A backup never restored is only a hope.
3. A dedicated app role that owns nothing it does not need, with UPDATE and DELETE revoked on `audit_log`. `npm run neon:grant-runtime -- <role>` does this, see [neon.md](neon.md).
4. `NODE_ENV=production`, `APP_ORIGIN`, `TRUST_PROXY`, TLS, and a real admin from `db:create-admin`. No `.test` users.
