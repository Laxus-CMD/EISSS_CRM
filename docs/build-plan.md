# Build plan

The loop works through these slices in order. Each slice runs lint, tests and build, gets a code review, and is committed locally. Nothing is pushed.

How each slice runs:
1. ARA (architecture-strategy agent) plans any slice that crosses module boundaries.
2. A builder implements it. Lint, tests, build and the PostgreSQL suite must pass.
3. CRA (code-reviewer agent) reviews it. Critical and High findings are fixed before commit.
4. Commit locally. Never push.
5. VLM (version-log-maintainer agent) updates CHANGELOG.md under Unreleased. At the end of a phase it previews the next version. Tagging and releasing wait for the owner.

Rules that hold for every slice:
- Fake data only.
- No new libraries without asking.
- No tables for a later phase.
- Accounting treatment, tax rates, account mappings and stock costing are never guessed. They are editable settings with labeled synthetic values, and each question goes under Open questions.

## Phase 3: Accounting

Status: slices 3.0 to 3.7 are done. The build uses synthetic data only, and documents can only be created on the sample entity. The PostgreSQL-only tests (listed in [postgres-checks.md](postgres-checks.md)) passed in the first CI run on 2026-11-28 (commit 95fc1b0, 304 server tests on PostgreSQL 17, none skipped). The local machine still has no PostgreSQL. Real use is blocked by the open questions below.

PostgreSQL check: start a throwaway server and run `TEST_DATABASE_URL=postgres://postgres@localhost:55432/postgres npm run test:pg`.

- [x] 3.0 Review and commit Codex's work: the CRM fixes first, then the ledger, documents and reports.
- [x] 3.1 Mount the chart of accounts, tax rate and report routes. Add the Config and Reports screens to Accounting. Let a finance approver add the next period. Before mounting config: a tax rate in use is never edited in place (a change is a new dated row), an account with posted lines keeps its code and classification, and config audits record before and after values.
- [x] 3.2 Posting mappings per entity, as editable settings: document kind to debit and credit accounts. A document builds its journal from the mapping. A missing mapping is rejected before a number is allocated. Tax is worked out from the rate in effect on the document date; the client never sends a tax amount. Accounting checks the customer and deal through CRM server functions, not CRM tables. A document and a new tax rate for the same code lock something shared, so a document never misses a rate added at the same moment.
- [x] 3.3 Documents screen in Accounting: invoices (from a customer or a deal), receipts, bills, expenses and bill payments. Approve, post and void. A voided document keeps its number and shows as Voided. Mount the documents API again here. Document audits record the number, journal and IP. isSample comes from the entity. The document list is paged. Add PostgreSQL tests for document creation racing a new mapping or tax rate on the same key and date, and for a rate edit racing a document (no deadlock). Decide whether an account archived mid-create may still get a draft (it may; see decisions).
- [x] 3.4 Receivables and payables aging from posted documents and their settlements. Every report has a table view.
- [x] 3.5 Customer 360 shows invoices, payments and balance. Sales reps see invoice status for their own accounts. Overview shows collections and bills due, grouped by due date.
- [x] 3.6 Structured invoice export, labeled as not the official tax office format until confirmed. Exports are audited.
- [x] 3.7 Phase 3 docs: README, permissions, decisions and the accounting changelog. Record what PostgreSQL checks still need CI (see [postgres-checks.md](postgres-checks.md)).

## Phase 4: Operations

Binding design: [phase-4-design.md](phase-4-design.md). Receiving needs stock, so 4.4 comes before 4.3b.

- [x] 4.1a Items: migration 011, the Phase 4 capabilities, `/api/operations/items`, the Operations page with an Items tab, and the milli quantity helper.
- [x] 4.1b Supplier view: operations creates and edits supplier-only accounts (one SQL rule for accounts and contacts, deals and activities not widened) and a Suppliers tab.
- [x] 4.2a Quotes: migration 012 (counters, quotes, lines, guard triggers), `/api/operations/quotes`, and a Quotes tab with create, edit draft, send, accept, reject and cancel. Numbers are internal references given at send.
- [x] 4.2b Sales orders and invoicing: migration 013 (orders, lines, guard triggers, one invoice link), `/api/operations/sales-orders`, an Orders tab, Create order on an accepted quote and an Invoice action for finance staff that makes one draft invoice through accounting's `createDocument` in the same transaction. Accounting gained `documentStates` and `documentIdForRequest`.
- [x] 4.3a Purchase orders with approval: migration 014 (POs, lines, guard triggers, maker-checker CHECK), `/api/operations/purchase-orders`, a Purchasing tab with an Awaiting my approval filter. The creator and submitter cannot approve.
- [x] 4.4 Stock movements and stock on hand, in quantities: migration 015 (append-only movements, item freeze trigger, negative stock refused), `/api/operations/stock`, a Stock tab, and `recordReceiptMovements` for 4.3b. Stock value waits for the costing decision.
- [x] 4.3b Receiving and bills: migration 016 (receipts, receipt lines, over-receipt and immutability triggers, the stock foreign key, the cancel guard), `receiving.ts` with `receiveGoods` and `billReceipt`, receiving status derived on the PO list and detail, a Receiving section with Receive goods and Create bill dialogs, and the demo. Goods received become one draft bill through accounting's server functions, once.
- [x] 4.5a Projects: migration 017 (projects with a budget that stays NULL when unset, unique code, `purchase_orders.project_id` editable only on a draft, a link check), `/api/operations/projects`, a Projects tab with create, edit and detail, and a project select on the PO dialog.
- [x] 4.5b Tagging bills and expenses to projects, with budget against actual cost from posted documents: migration 018 (append-only `project_documents`, a trigger that allows only an unposted, unvoided bill or expense and an active project), accounting's read-only `costByDocument`, `tagDocument` and the summary, automatic tagging in `billReceipt`, a Tag a document control on the project and a Project row on the document, and the demo.
- [ ] 4.6 Customer 360 orders, Overview items for operations, and Phase 4 docs.

## Phase 5: HR

- [ ] 5.1 Full employee records, department and manager screens. No pay, government IDs, bank details, health data, home address or birth date.
- [ ] 5.2 Leave types and balances. Balances change only through recorded grants and adjustments.
- [ ] 5.3 Leave requests and approvals. Managers approve their team. Nobody approves their own. No medical details.
- [ ] 5.4 Overview approvals and Phase 5 docs.

## Phase 6: Switch-over tools

- [ ] 6.1 Import of old data: customers, suppliers, items and employees, with a dry run.
- [ ] 6.2 Opening balances as one balanced journal into a configured opening balance account.
- [ ] 6.3 Parallel run check: compare an imported old trial balance with ours for a period.
- [ ] 6.4 Switch-over checklist, including the backup and tested restore that must exist before real data.

The parallel run itself and the switch are the owner's job. They need real data.

## Open questions for the owner and accountant

- Whether manual journals need a second approver, like bills and payments.
- Chart of accounts and which account each document kind posts to.
- Which tax rates apply, from which dates, and how tax is rounded (per line or per document).
- Which document kinds need approval, and whether expenses do.
- Whether a closed period can ever be reopened, and by whom.
- Whether accounting periods are always calendar months.
- Whether an account that already has postings may be classified once when it had no classification (the app allows it now).
- Who may edit the chart of accounts and tax rates (the app allows the finance approver only).
- Whether tax rates need a name and description beyond a code.
- The tax office export format for invoices.
- How stock is costed (for example FIFO or weighted average), and when cost of goods sold is posted.
- Leave types, yearly entitlements and whether unused leave carries over.
- The opening balance account and the cutover date.
- Whether receipts and bill payments ever carry tax (the app refuses a tax code on them now).
- Whether one document may mix tax codes across its lines (the app allows one tax code per document).
- The rounding for each tax rate: per line or per document, and half up or half to even. The sample rate uses per line and half up, which is synthetic.
- Whether the receivable account an invoice debits must always be the one its receipt credits, and the same for bills and payables. The app does not check that the mappings agree.
- Which party an expense uses: a supplier account, as the app requires now, or something else such as an employee.
- Who may void a posted document. The app allows the finance approver only. Finance staff may void a draft.
- Which date a void journal takes. The app asks for it, and it must be in an open period and not before the document date.
- Whether a void needs a reason code from a list. The app takes free text of up to 500 characters.
- The document number format or prefix. The app uses plain numbers per kind and keeps them after a void.
- The ASA suggests that the aging reports in 3.4 exclude voided documents and their settlements. The app now does this as of the report date (see decisions). Confirm it.
- Whether sales reps may see invoice status of their own accounts (the app allows it) and whether operations may see money (it does not).
- Whether Customer 360 and Overview money should include sample entities (the app does, with a Sample badge).
- Which tax office invoice export format and numbering the company must use, and whether the audited JSON and CSV may be used meanwhile.
- How the customer balance should treat invoices dated in the future (the app leaves them out until their date).
- When documents may be created on real entities. The app refuses it until the owner enables it.
- Whether the aging report needs a cap or summary mode for large entities (it returns every open item).
- The first production backup, restore drill and hosting, which block real data (see backend.md).

### Phase 4 open questions

- Who approves purchase orders and any value threshold.
- Over-receipt tolerance and closing a PO short (none allowed for now).
- Reversing a wrong receipt, and billing a receipt of free goods (refused for now, receiving them is allowed).
- Whether a voided invoice lets the order be invoiced again, and partial invoicing. Both stay blocked for now: a voided invoice keeps the order linked and the order says a new invoice needs an owner decision.
- Negative stock policy and who adjusts stock.
- Stock outbound against orders, supplier returns, several locations, unit conversion.
- Rounding of a line when quantity times price needs it.
- Tax on PO prices and whether non-recoverable input tax counts in project actuals.
- Whether operations may see project actuals.
- Project budget categories and whether tagging after posting is ever allowed.
- Whether a bill made from a PO receipt should be taggable to a closed project (it is, today, because the PO committed the cost), and whether a closed project should block that.
- Whether the posted but future-dated cost counts in the actual.
- Searching the documents to tag by number: unposted bills and expenses have no number yet, and the documents list has no text filter, so the Tag a document dialog filters by memo and account name on the screen. A server text filter is a later option.
- Official numbering for quotes, orders and POs.
- Quote validity, discounts and customer prices.
- Whether operations should also work deals on supplier accounts, and whether suppliers need an owner list apart from operations users.
