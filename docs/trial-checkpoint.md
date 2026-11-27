# Phase 3 trial checkpoint

## Baseline

Local `main` is at `0f3b69a` and the package version is `0.1.0`. Phases 1 and 2 are the starting baseline. The committed migration chain ends at `004_crm.sql`. The working tree includes prior CRM fixes and an uncommitted Phase 3 ledger slice with `005_accounting_ledger.sql`, accounting routes and tests, and an accounting changelog. The repository has no configured remote, tags, or verified deployment.

## Phase 3 pending

The working ledger slice covers entity-scoped PHP manual journals, reversals, period close, and synthetic setup. Phase 3 remains open. Document workflows, official numbering, editable effective-dated tax configuration, reports, and Customer 360 and Overview integration are still pending. The dedicated [accounting changelog](accounting-changelog.md) tracks work under Unreleased.

## Trial friction and recovery

| Item | Evidence and recovery |
| --- | --- |
| UUID handling | Accounting routes normalize UUID inputs to lowercase. Exercise mixed-case IDs through lookups, posting, and idempotent retries to verify that equivalent IDs resolve consistently. |
| RR (Repeatable Read) | Period overlap protection writes to the shared legal-entity row so a stale concurrent writer can fail with a serialization error. The ledger suite includes a stale-snapshot test. Run it against PostgreSQL using separate connections and retry the whole transaction when serialization fails. |
| Sample setup | The development seed installs a labeled synthetic entity, two neutral fixture accounts, and a period for the current month in the company time zone. Rerun the seed twice against a disposable database and verify a single setup, including the calendar boundary. |
| Failed SQL assertion | The checkpoint request identifies a failed SQL assertion. Its exact statement, output, and resolution are unverified here. Rerun the focused ledger suite, capture the engine and SQLSTATE if it recurs, and check the persisted database state before changing either the code or the expectation. |

## Next action and gates

Implement accounting document posting using explicit, entity-scoped mappings for invoices, receipts, bills, expenses, and bill payments. Build and test the configurable posting path with synthetic mappings. Reject a missing mapping before allocating a number or writing a journal. Enable official use only after the applicable mappings, tax configuration, numbering convention, and export requirements are confirmed.

- Verify on fresh PGlite and PostgreSQL databases, including migration from the Phase 2 schema. Exercise posting versus period close, duplicate retries, concurrent number allocation, and the Repeatable Read scenario on PostgreSQL.
- Require one transaction for the document, balanced journal, official number, and audit event. Test rolled-back numbering, closed-period rejection, immutable postings, exact reversals, entity isolation, stale versions, and maker-checker permissions.
- Run lint, tests, and build. Review the posting slice against the architecture and code review agent checklists. Record verified behavior and any outstanding checks in the accounting changelog before calling Phase 3 complete.

## Pre-boundary corrections

Recorded 2026-11-27 at 19:28:27 +08:00 (Asia/Shanghai). The entries below describe pre-boundary events. Individual event times were unavailable.

- Tool authorization approved the download of standalone PostgreSQL 19 for a disposable trial. Cache enumeration failed with `EPERM`. Startup via `pg_ctl` failed with restricted-token error 87. The trial recovered by launching `postgres.exe` directly on localhost port `55793`.
- The first UI implementation hit an encoding failure and was rewritten. The reports migration encoding error and the Express parameter type errors were also corrected.
- Document, report, and UI integration remains pending. Implementing document posting with explicit mappings remains the next action.
