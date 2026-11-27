# Changelog

Notable changes to EISSS CRM. Newest first.

## Unreleased

### Added

- Accounting ledger groundwork: legal entities, chart of accounts, periods and journal entries. The database checks balance, immutability and closed periods. (0fc9a8d)
- Manual journals post once per request ID and reverse in full. Finance approvers close periods. (0fc9a8d)
- Server logic for documents, effective-dated tax rates and reports, not mounted yet. It waits for posting mappings and calculated tax. Uses a synthetic sample entity only. (0fc9a8d)
- Chart of accounts and tax rate screens. Finance approvers edit them and add the next period. (226982c)
- Ledger reports shown as tables with exact BigInt totals. Aging waits for posted documents. (226982c)

### Changed

- Deals list in pages of 50 on the pipeline board and in Customer 360. (790e8b4)
- Accounts with postings keep their code and classification, even when an edit races a posting. Used tax rates change only by a new dated row. Config audits keep before and after values. (226982c)

### Fixed

- A deal can no longer land in an archived stage under parallel writes. Restoring a deal needs an active stage, and moving from Lost to Won clears the loss reason. (790e8b4)
- Archived leads must be restored before conversion. (790e8b4)
- Follow-up counts cover the full scoped set while the preview stays bounded. (790e8b4)
- When a contact or deal moves account, its old activities lose that link, with an audit entry for each. (790e8b4)

## 0.1.0 · Phases 1 and 2

Version 0.1.0 in package.json covers Phases 1 and 2, up to 0f3b69a. It has no Git tag yet.
