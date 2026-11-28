# Changelog

Notable changes to EISSS CRM. Newest first.

## Unreleased

### Added

- Phase 4 design for Operations, and eleven new capabilities for items, sales, purchasing, stock, suppliers and projects. Only items and suppliers are used so far.
- Items: goods and services with a unique SKU, a sale price and a reorder level. Operations creates, edits, archives and restores them. Sales, finance, director and leadership read them. Quantities are exact thousandths.
- Operations page with Items and Suppliers tabs. Tabs and the menu follow capabilities.
- Quotes: draft, send, accept, reject and cancel, with lines, a valid until date and an internal reference number given at send (shown as Quote 12). Totals are exact and a line that would need rounding is refused. A sent quote is frozen by the database. Sales reps and managers write quotes for their own or team accounts, and other readers see them within their account scope. Expired shows for a sent quote past its date.
- Operations can add and edit supplier-only accounts and their contacts. It cannot touch customers, accounts that are both, deals or activities. A supplier-only account may be owned by operations.

- Accounting ledger groundwork: legal entities, chart of accounts, periods and journal entries. The database checks balance, immutability and closed periods. (0fc9a8d)
- Manual journals post once per request ID and reverse in full. Finance approvers close periods. (0fc9a8d)
- Server logic for documents, effective-dated tax rates and reports, not mounted yet. It waits for posting mappings and calculated tax. Uses a synthetic sample entity only. (0fc9a8d)
- Chart of accounts and tax rate screens. Finance approvers edit them and add the next period. (226982c)
- Ledger reports shown as tables with exact BigInt totals. Aging waits for posted documents. (226982c)
- Posting mappings screen. Each legal entity has dated mappings that name the accounts each document kind posts to. Finance approvers edit them. (c815c5f)
- Tax rates have a rounding setting, per line or per document, with no default. A rate without rounding cannot be used on a document. (c815c5f)
- Documents tab in Accounting: invoices, receipts, bills, expenses and bill payments. Create, approve, post and void. A voided document keeps its number and shows as Voided. Lists are paged with kind, status and account filters. (6885fe6)
- Invoice export as JSON or CSV, labeled not the official tax office format. Exports are audited.
- Void reverses a posted document's journal on a date in an open period. A settled invoice or bill cannot be voided until its receipts or payments are. Document journals can no longer be reversed from the Journals tab. (6885fe6)

### Changed

- Deals list in pages of 50 on the pipeline board and in Customer 360. (790e8b4)
- Accounts with postings keep their code and classification, even when an edit races a posting. Used tax rates change only by a new dated row. Config audits keep before and after values. (226982c)
- A document pins its posting mapping and tax rate when it is created. Posting builds the journal only from them. (c815c5f)
- The server works out tax. The client sends net amounts and a tax code, never journal lines or tax. The documents API stays off until slice 3.3. (c815c5f)
- A new tax rate or mapping must start after the latest document that used the old one. Config edits and documents share locks, so a new row is never missed or backdated. (c815c5f)
- Accounting checks customers, suppliers and deals through CRM functions. (c815c5f)

### Fixed

- A deal can no longer land in an archived stage under parallel writes. Restoring a deal needs an active stage, and moving from Lost to Won clears the loss reason. (790e8b4)
- Archived leads must be restored before conversion. (790e8b4)
- Follow-up counts cover the full scoped set while the preview stays bounded. (790e8b4)
- When a contact or deal moves account, its old activities lose that link, with an audit entry for each. (790e8b4)

## 0.1.0 · Phases 1 and 2

Version 0.1.0 in package.json covers Phases 1 and 2, up to 0f3b69a. It has no Git tag yet.
