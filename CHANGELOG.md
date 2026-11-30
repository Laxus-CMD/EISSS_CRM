# Changelog

Notable changes to EISSS CRM. Newest first.

## Unreleased

Status: Phase 3 (slices 3.0 to 3.7) and Phase 4 slices 4.1a, 4.1b, 4.2a, 4.2b, 4.3a, 4.4, 4.3b, 4.5a and 4.5b are built. Slice 4.6 to Phase 6 are not started. Proposed next version is 0.2.0. It is not tagged and package.json still says 0.1.0.

### Added

- Sales Pursuits, phase A (data and access model, no screens yet): migrations 019 to 022 add sales territories and 17 provisional regions (accounts start Unassigned), winnability and pursuit lines on deals, a customer PO table and one definition of booked sales (confirmed orders only, by customer PO date), empty tables for targets and immutable reporting snapshots, and an append-only pursuit thread whose stage changes the database logs itself. New capabilities territoryRead and targetsWrite; the Territory Intelligence page is now gated on territoryRead. A stage change now needs a named actor. Nothing is renamed or exposed yet. See docs/sales-pursuits-plan.md.
- Territory Intelligence (new page, in review): a map of the Philippines with three selectable sales territories (Luzon, Visayas, Mindanao), a panel, a target-against-actual chart and a sales-distribution ring, all on one selection kept in the URL. Boundaries come from geoBoundaries (CC BY 3.0 IGO) through a reproducible build script. The page shows only a historical reporting snapshot and says so; the demo uses invented figures, and the real build shows "not connected" until a snapshot is stored server-side. Pipeline, receivables, work orders and map layers are listed as unavailable because no record carries a territory or location. No server, shared or migration files changed. See docs/territory-intelligence.md for the open decisions. Committed as 82fc8eb after three CRA passes (the last: pass with warnings, its one substantive warning fixed). Verified on the final tree, run one step at a time with two test workers: typecheck exit 0, lint exit 0, full suite exit 0 (61 files, 960 passed, 50 skipped), production and demo builds exit 0, and a scan of every source file and both build outputs found no real company figures. Sales Pursuits is designed but not built: see docs/sales-pursuits-plan.md.

- Tagging and actual cost (4.5b): finance staff tag an unposted bill or expense to an active project, from the project or from the document. A tag is never changed. The project shows budget, actual (posted bills and expenses, before tax, as of today), variance, and pending documents apart, to people who can read Accounting. Operations sees the budget and no actual. A bill made from a receipt of a purchase order with a project is tagged automatically. Accounting gained a read-only `costByDocument`. Migration 018.
- Projects (4.5a): a code, name, status, dates and an optional budget (No budget set is never zero). Operations creates, edits, archives and restores them and links an active project to a draft purchase order. A Projects tab. Migration 017.
- Goods receiving and bills (4.3b): operations receives goods against an approved purchase order, line by line, never more than was ordered. Items that track stock add to stock. Each receipt gets an internal number and cannot change. The order shows Nothing received, Partly received or Fully received, with a list filter, and cannot be cancelled once anything is received. Finance staff turn a receipt into one draft bill in a sample entity, with items equal to quantity times the agreed price, and the receipt shows the bill state (None, Draft bill, Awaiting approval, Posted, Voided). Migration 016.
- Stock (4.4): an append-only log of issues and adjustments with a reason, and stock on hand in quantities only. Negative stock is refused. A Stock tab shows on hand, a Below reorder flag and the movements of each item. Operations issues and adjusts. A mistake is corrected with an opposite movement. An item's unit and stock tracking lock once it has a movement. Receiving will add stock in slice 4.3b. Migration 015.
- Purchase orders (4.3a): draft, submit, approve, reject and cancel, with lines at the agreed supplier price, an expected date and an internal reference given at submit (shown as Purchase order 12). Operations creates and submits. A finance approver or director approves, never the creator or the submitter, and there is no value threshold. A rejection needs a reason. The Purchasing tab has an Awaiting my approval filter for approvers.
- Sales orders and invoicing (4.2b): an order is made from an accepted quote (lines copied as a snapshot, one order per quote) or directly, then confirmed with an internal reference. Finance staff turn a confirmed order into one draft invoice in a sample entity in a single step. A retry returns the same invoice and an invoiced order cannot be cancelled. The Orders tab shows the invoice state (None, Draft invoice, Awaiting approval, Posted, Voided).
- Quotes (4.2a): draft, send, accept, reject and cancel, with lines, a valid until date and an internal reference number given at send (shown as Quote 12). Totals are exact and a line that would need rounding is refused. A sent quote is frozen by the database. Sales reps and managers write quotes for their own or team accounts, and other readers see them within their account scope. Expired shows for a sent quote past its date. Migration 012 and a Quotes tab. (5af0ece)
- Supplier view (4.1b): Operations can add and edit supplier-only accounts and their contacts. It cannot touch customers, accounts that are both, deals or activities. A supplier-only account may be owned by operations. A Suppliers tab. (c443c3e)
- Items (4.1a): goods and services with a unique SKU, a sale price and a reorder level. Operations creates, edits, archives and restores them. Sales, finance, director and leadership read them. Quantities are exact thousandths. Migration 011. (c443c3e)
- Operations page with Items and Suppliers tabs. Tabs and the menu follow capabilities. (c443c3e)
- Phase 4 design for Operations, and eleven new capabilities for items, sales, purchasing, stock, suppliers and projects. Only items, suppliers and quotes are used so far. (c443c3e)
- Phase 3 docs (3.7): README, permissions, decisions, the accounting changelog and the list of PostgreSQL checks. (2c14591)
- Invoice export (3.6) as JSON or CSV, labeled not the official tax office format. Exports are audited. (fa36074)
- Customer 360 shows invoices, receipts and balance. Overview shows collections and bills due (3.5). Migration 010. (6e42a71)
- Receivables and payables aging from posted documents, as of any date (3.4). (a60be61)
- Documents tab in Accounting (3.3): invoices, receipts, bills, expenses and bill payments. Create, approve, post and void. A voided document keeps its number and shows as Voided. Lists are paged with kind, status and account filters. Migration 009. (6885fe6)
- Void reverses a posted document's journal on a date in an open period. A settled invoice or bill cannot be voided until its receipts or payments are. Document journals can no longer be reversed from the Journals tab. (6885fe6)
- Posting mappings screen (3.2). Each legal entity has dated mappings that name the accounts each document kind posts to. Finance approvers edit them. Migration 008. (c815c5f)
- Tax rates have a rounding setting, per line or per document, with no default. A rate without rounding cannot be used on a document. (c815c5f)
- Chart of accounts and tax rate screens (3.1). Finance approvers edit them and add the next period. (226982c)
- Ledger reports shown as tables with exact BigInt totals. (226982c)
- Accounting ledger groundwork (3.0): legal entities, chart of accounts, periods and journal entries. The database checks balance, immutability and closed periods. Manual journals post once per request ID and reverse in full. Finance approvers close periods. Uses a synthetic sample entity only. (0fc9a8d)

### Changed

- Executive Intelligence redesign. The navy theme is now Obsidian (dark) and Porcelain (light), with self-hosted Geist type, layered tonal surfaces with ghost hairlines instead of boxed cards, and shared motion tokens. The sidebar collapses to an icon rail that keeps sign-out, Appearance and the save status, with a lifted pill for the active item and a section breadcrumb above the page. Overview leads with one metric strip (open pipeline, receivables, won this month, your follow-ups), each figure only when the server sent it, neutral in colour with red only on real exceptions such as overdue. The pipeline is a column chart with an axis, gridlines, a custom tooltip that also opens from the keyboard, and a table view; money by due date is a column chart inside Collections and Bills; owner share is a ring; follow-ups carry a stacked distribution. No trends or percentage changes are shown, since Overview has no history. The Pipeline board, buttons, tabs, dialogs, empty, error and loading states and the sign-in page are restyled; other modules use the shared table, panel and form styles. Muted text on matcha-light and monochrome-light was darkened to meet AA, and the theme test now checks it. Verified: typecheck, lint, 895 tests, both builds, and screenshots of every module in both themes at 1440 wide plus Overview at 390 and 820. Review: three CRA passes, no open blocking findings. The pipeline card has a Period control (All, Q1 to Q4, with a year): a quarter regroups open deals by expected close date from the deals themselves, counts deals with no date apart, and says how many fall in other periods. Known gaps: no time-series charts, because the data has none; the tooltip cannot be hovered itself.

- Deals list in pages of 50 on the pipeline board and in Customer 360. (790e8b4)
- Accounts with postings keep their code and classification, even when an edit races a posting. Used tax rates change only by a new dated row. Config audits keep before and after values. (226982c)
- A document pins its posting mapping and tax rate when it is created. Posting builds the journal only from them. (c815c5f)
- The server works out tax. The client sends net amounts and a tax code, never journal lines or tax. (c815c5f)
- A new tax rate or mapping must start after the latest document that used the old one. Config edits and documents share locks, so a new row is never missed or backdated. (c815c5f)
- Accounting checks customers, suppliers and deals through CRM functions. (c815c5f)

### Fixed

- A deal can no longer land in an archived stage under parallel writes. Restoring a deal needs an active stage, and moving from Lost to Won clears the loss reason. (790e8b4)
- Archived leads must be restored before conversion. (790e8b4)
- Follow-up counts cover the full scoped set while the preview stays bounded. (790e8b4)
- When a contact or deal moves account, its old activities lose that link, with an audit entry for each. (790e8b4)

## 0.1.0 · Phases 1 and 2

Version 0.1.0 in package.json covers Phases 1 and 2, up to 0f3b69a. It has no Git tag yet.
