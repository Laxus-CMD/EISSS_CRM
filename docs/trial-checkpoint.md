# Phase 3 trial checkpoint

> Historical. This note records the start of the Phase 3 trials and is no longer current. For current work see [accounting-changelog.md](accounting-changelog.md) and [build-plan.md](build-plan.md).

## Current status

Phase 3 slices 3.0 to 3.6 are committed locally on `main`. The migration chain runs to `010_documents_by_account.sql`. Accounting has a ledger, documents with approve, post and void, reports including aging, Customer 360 and Overview money, and invoice export. Everything uses synthetic data. Official use waits for the owner's answers. The repository still has no remote, tags or verified deployment. Checks that only run on PostgreSQL are in [postgres-checks.md](postgres-checks.md).

## Trial friction and recovery (from the original checkpoint)

| Item | Evidence and recovery |
| --- | --- |
| UUID handling | Accounting routes normalize UUID inputs to lowercase. Exercise mixed-case IDs through lookups, posting and idempotent retries. |
| RR (Repeatable Read) | Period overlap protection writes to the shared legal-entity row so a stale concurrent writer can fail with a serialization error. The ledger suite has a stale-snapshot test that runs on PostgreSQL only. |
| Sample setup | The development seed installs a labeled synthetic entity. Rerun the seed twice against a disposable database and verify a single setup. |
| Failed SQL assertion | The original checkpoint reported a failed SQL assertion. Its statement and resolution were never recorded. If it recurs, capture the engine and SQLSTATE and check the database state before changing code or expectation. |

## Pre-boundary corrections

Recorded 2026-11-27 at 19:28:27 +08:00 (Asia/Shanghai). Individual event times were unavailable.

- A disposable standalone PostgreSQL download was approved for a trial. Cache enumeration failed with `EPERM`. Startup via `pg_ctl` failed with restricted-token error 87. The trial recovered by launching `postgres.exe` directly on localhost port 55793.
- The first UI implementation hit an encoding failure and was rewritten. The reports migration encoding error and the Express parameter type errors were also corrected.
