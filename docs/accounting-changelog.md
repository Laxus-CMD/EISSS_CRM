# Accounting changelog

## Unreleased

- Added entity-scoped PHP journal entries and lines, chart accounts, and dated periods.
- Added manual journal posting, full reversal, and version-checked period close for finance roles. Retrying a journal with the same request ID returns its original posting.
- Added database checks for exact balance, immutable postings, valid reversals, and open periods. Accounting writes and their audit events share one transaction.
- The development seed provisions a labeled synthetic entity, two neutral ledger accounts, and a period for the current month in the company time zone.
- Mounted the chart of accounts, tax rates and ledger reports (trial balance, general ledger, profit and loss and balance sheet). Finance approvers edit the setup and add the next period. Accounts with postings keep their code and classification, used tax rates change only by a new dated row, and config audits keep before and after values. Aging reports wait for posted documents. The sample entity has one tax rate coded SYNTHETIC-NOT-REAL.
- This slice is for synthetic data. Its journal IDs are internal identifiers. Official document numbering and document workflows are pending.
