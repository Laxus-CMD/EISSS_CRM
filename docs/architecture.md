# Architecture

One app, one database, clear modules. No microservices.

```
Browser (React, hash routes) ──/api──> Express 5 (server/app.ts)
                                        │ helmet, no-store, httpsOnly, csrfGuard, loadSession, json(32kb), requireAuth
                                        ├─ auth/       sign-in provider, sessions
                                        ├─ core/users  admin only
                                        ├─ core/accounts ── core/contacts (through accounts' functions)
                                        ├─ core/employees + departments
                                        ├─ accounting/ routes, report routes and documents (mounted under /api/accounting)
                                        ├─ operations/ items, quotes, sales orders, purchase orders, stock, goods receiving and projects with document tags (/api/operations)
                                        ├─ accounting/receivables  Customer 360 money (/api/receivables) and Overview due work
                                        ├─ core/search, core/overview (read through the modules' WHERE builders)
                                        └─ core/audit  (written by every module inside its own transaction)
                                       PostgreSQL (PGlite locally)
```

## Rules of the codebase

- **The server owns business data.** Zustand stores hold UI state only: theme, toast, save status, who is signed in. Nothing about accounts or people is written to the browser. Only the theme choice is.
- **Modules talk through functions.** Contacts check their account with `requireEditableAccount()` from the accounts module and never query its table to decide access. Search and Overview use each module's exported `…Where()` and `count…()` functions, so a count always equals its list.
- **Operations is one-way.** `server/operations/` may import core modules and, later, accounting's exported functions. Accounting and `core/accounts` never import it, and `boundaries.test.ts` scans for that.
- **One place per rule.** Roles and capabilities: `shared/access.ts`. Row scopes: `server/access/scope.ts`. Due groups: `shared/due.ts`. Focus banner order: `src/features/overview/focus.ts`.
- **Money reads share one query.** `liveSql` in `server/accounting/reports.ts` is the live and settled rule behind aging, `GET /api/receivables/accounts/:accountId` (Customer 360, not under `/api/accounting` so reps pass) and the Overview `collections` and `bills` blocks. Overview gets rows from `dueDocuments` and groups them with `dueGroup`. Accounting names accounts only through `accountNames`.
- **Pure business rules take the time as input.** `dueGroup(due, now, timeZone)`, `focusFor(...)`, `capabilities(roles, hasReports)`.
- **Thin components.** Pages load through `useLoad` (loading, ready and error stay apart) and save through `useVersionedSave` (tracks the sidebar status, keeps input on a 409).
- **Every mutation is one transaction:** permission checks, the versioned write and the audit entry. If any step throws, nothing is kept.

## Sign-in

`server/auth/provider.ts` defines an `AuthProvider`. Email and password is the only one now. Company SSO (Google or OpenID Connect) is a second provider that verifies its token on the server, finds the user by a linked identity (an `auth_identities` table added then) and returns the same result. Sessions, roles and the audit log do not change.

## Save status

`useSaveStore.track(key, label, fn)` wraps every save. The sidebar shows **All changes saved**, **Saving…** or **Not saved** in words. A failure stays until the same record saves or the person dismisses it, and it leads the Overview focus banner.

## Demo mode

`npm run build:demo` (Vite mode `demo`, base from `DEMO_BASE` (the Pages workflow sets it to the repository path), output `dist-demo`) loads `src/demo/` through a dynamic import behind `import.meta.env.VITE_DEMO`. It replaces `fetch` for `/api` with a handler that answers GET from synthetic data, applies `shared/access.ts` and refuses every write with 403. `scripts/demo.ts` fails either build when demo text is in the normal bundle or missing from the demo one. `.github/workflows/pages.yml` deploys it.

## Screens

| Route | Page |
| --- | --- |
| `#/overview` | Focus banner, action items, due work layout, counts, accounts by owner (chart and table) |
| `#/leads`, `#/leads/<id>` | Lead list, lead detail with convert and activities |
| `#/deals` | Pipeline board (drag, keyboard or Move to) and a table view |
| `#/accounts`, `#/accounts/<id>` | Account list with CSV import, Customer 360 with deals, activities, invoices, payments received and balance |
| `#/employees`, `#/employees/<id>`, `#/employees/departments` | Employee records, departments (HR) |
| `#/accounting/<entity>/<tab>` | Periods, journals, documents (invoices, receipts, bills, expenses and bill payments, with approve, post, void and invoice export), chart of accounts, tax rates, posting mappings and reports (each report as a table, including receivables and payables aging) |
| `#/operations`, `#/operations/<tab>` | Operations. Tabs follow capabilities: Items (`itemsRead`), Quotes and Orders (`salesRead` with account read), Stock (`itemsRead`), Purchasing (`purchasingRead`, with the Receiving section on an approved PO) and Suppliers (`suppliersWrite` or `purchasingRead`, with account read). Projects (`projectsRead`) shows budget against actual cost to people who can read accounting. See [phase-4-design.md](phase-4-design.md) |
| `#/admin`, `#/admin/audit`, `#/admin/import`, `#/admin/stages` | Users and roles, audit log, CSV import, deal stages |

Screens follow one rule apart from the server rule: an Accounting screen may embed exactly one operations component (`DocumentProject`, the Project row of a document), and operations screens may import only `documentsApi` from accounting. `tests/frontend-boundaries.test.ts` checks it. This is UI composition only. The server never lets accounting import operations.

Below the `lg` breakpoint the sidebar becomes a header with search and a bottom tab bar.
