# Accounting changelog

Phase 3 summary, newest first. The project [CHANGELOG.md](../CHANGELOG.md) holds the same work with commit hashes. All accounting data is synthetic. Official use waits for the owner's answers in [build-plan.md](build-plan.md).

## Unreleased

### 3.6 Invoice export (fa36074)

- Added structured invoice export as JSON or CSV, for one posted or voided invoice and for a date range (up to 1000 documents and 20000 item rows). Every file says it is not the official tax office format.
- Exports are audited with format, count and IP. A failed audit write fails the export. The Documents tab and the document dialog have an Export button.

### 3.5 Customer 360 and Overview (6e42a71)

- Customer 360 shows invoices, payments received and balance as of today, across every legal entity, for people with `receivablesRead`. Reps see their own accounts. Voided documents are listed and not counted.
- Overview shows collections and bills due, grouped by due date, with an urgent action when any are overdue.
- Migration 010 adds an index for reads by account.

### 3.4 Aging (a60be61)

- Added receivables and payables aging as of any date from posted documents and their settlements. A void dated after the report date does not change it. Rows group by customer or supplier with subtotals and totals per bucket. A row opens its document.
- Aging, Customer 360 and Overview share one query builder.

### 3.3 Documents (6885fe6)

- Mounted the documents API and the Documents tab: invoices (from a customer or a deal), receipts, bills, expenses and bill payments, with approve, post and void. The list is paged and filtered.
- A voided document keeps its number and shows as Voided. A posted one is reversed by a journal on a date the approver picks. The journals screen cannot reverse a document journal. Migration 009 adds the void columns and guard.
- Document audits record the number, journals and IP.

### 3.2 Posting mappings and tax (c815c5f)

- Added posting mappings per entity (migration 008): dated rows that say which accounts each document kind posts to, with an optional tax account and side.
- Tax rates gained a rounding setting with no default. A document works out its own tax from the rate in effect on its date and pins that rate and mapping. The client no longer sends journal lines or tax amounts.
- A document with no mapping, no rate or a rate without rounding is refused before anything is written. Customers and deals are checked through CRM functions.

### 3.1 Chart, tax rates and reports (226982c)

- Mounted the chart of accounts, tax rates and ledger reports (trial balance, general ledger, profit and loss and balance sheet). Migration 007 adds classification and tax rates. Finance approvers edit the setup and add the next period.
- Accounts with postings keep their code and classification. Used tax rates change only by a new dated row. Config audits keep before and after values.

### 3.0 Ledger groundwork (0fc9a8d)

- Added entity-scoped PHP journal entries and lines, chart accounts and dated periods (migration 005). Documents arrived in migration 006.
- Added manual journal posting, full reversal and version-checked period close for finance roles. A retry with the same request ID returns the original posting.
- The database checks exact balance, immutable postings, valid reversals and open periods. Accounting writes and their audit events share one transaction.
- The development seed provisions a labeled synthetic entity, fixture accounts, one synthetic tax rate (SYNTHETIC-NOT-REAL), one mapping per kind and a period for the current month in the company time zone.

## Checks that still need PostgreSQL

See [postgres-checks.md](postgres-checks.md).
