# Phase 4 design: Operations

Decided before slice 4.1 starts. Builders follow this file. If a slice needs to differ, change this file in the same commit and say why.

## Module layout and direction

```
server/operations/
  items.ts  sales.ts (quotes, orders, conversion)  purchasing.ts  receiving.ts  stock.ts  projects.ts
  numbering.ts  locks.ts  routes  index.ts   mounted at /api/operations
```

- Operations may import `core/accounts`, `core/deals`, `core/audit`, `core/versioned`, `access/scope`, `shared/*` and the exported functions of `accounting/documents.ts`.
- Only `core/overview` may import operations read functions (counts and `...Where()`), as it does for accounting. `core/accounts` and `core/contacts` never do.
- Accounting and `core/accounts` never import operations. A test scans the whole `server/accounting` and `server/core` trees (static, `require` and dynamic imports, comments ignored) and allows only `core/overview` and `app.ts`. It also fails if operations holds `FROM accounting_` or `JOIN accounting_` SQL.
- Operations never selects accounting tables. It holds foreign keys to `accounting_documents(id)` only.
- Accounting adds two small read-only batch functions: `documentStates(t, entityId, ids)` (status, number, total) and `costByDocument(t, ids, through)` (kind, net, live state, same live rule as aging).
- Links live in operations-owned tables. `documentInput` and the document guard trigger are not changed.

## Capabilities

| Cap | Who | Rows |
| --- | --- | --- |
| `itemsRead` (items, stock on hand) | sales rep, sales manager, director, operations, finance staff, finance approver, leadership | all |
| `itemsWrite`, `stockWrite` | operations | all |
| `suppliersWrite` | operations | supplier-only accounts |
| `salesRead` (quotes, orders) | same roles as `itemsRead` | follow `accountsRead` through the account |
| `salesWrite` (create, edit, accept, cancel) | sales rep (own), sales manager (team) | follow `accountsWrite` |
| `purchasingRead` | operations, finance staff, finance approver, leadership, director | all |
| `purchasingWrite` (create, edit draft, submit, receive, cancel) | operations | all |
| `purchasingApprove` | finance approver, director | all |
| `projectsRead` | operations, finance staff, finance approver, director, leadership | all |
| `projectsWrite` | operations | all |

- Invoicing an order needs `salesRead` plus `journalPost` (finance staff). Billing a receipt needs `purchasingRead` plus `journalPost`. Tagging a bill or expense to a project needs `journalPost`.
- Project actuals show only with `accountingRead`. Operations sees the budget. Actual and variance are absent, never zero.
- A PO approver is never the creator or the submitter. Receiving by the creator is allowed.
- Operations may create and edit supplier-only accounts (supplier flag set, customer flag not set). The flags cannot be flipped to add customer. Accounts that are both stay read-only for operations. The rule is one SQL helper (`accountsManageable`) used by accounts and contacts. Deals, activities and leads keep the narrow sales rule, so operations cannot work them (changed in 4.1b so nothing widens).

## Quantities, money and numbering

- Quantities are `bigint` integer thousandths, named `*_milli`, sent as strings. Cap 1e12.
- A line total is `qty_milli * unit_price_minor / 1000`. A line that would need rounding is refused with "needs rounding, set by accountant". The database checks `line_total_minor::numeric * 1000 = qty_milli::numeric * unit_price_minor`.
- No tax on quotes, orders or POs. Finance picks the tax code at conversion. No cost field on items.
- One table `operations_counters(kind, last_number)` with the same upsert as the document counters. Kinds: quote, sales_order, purchase_order, goods_receipt. The number is given on first leaving draft. The counter increment is the last write. A cancelled record keeps its number. The UI says "Internal reference" and claims no official numbering.
- Every header has `version`, `archived_at`, `created_by` and `is_sample`. Lines are replaced with the header version bump, in draft only. Line limit 50. Create, convert, receive and stock endpoints take a `requestId` with `UNIQUE(created_by, request_id)` and a request hash. Every mutation is one transaction and audited with values.

## Tables (migrations from 011)

- 011_items: `items(id, sku, name, description, kind goods|service, uom, tracks_stock, sale_price_minor null, reorder_level_milli null, currency PHP, version, archive, is_sample)`. Unique lower(sku) including archived. `tracks_stock` only for goods. `tracks_stock` and `uom` frozen once a movement exists.
- 012_quotes: counters, `quotes` (draft, sent, accepted, rejected, cancelled; valid_until; expired is computed), `quote_lines`. Guard triggers: after sent only status moves; lines change only while the parent is draft.
- 013_sales_orders: `sales_orders` (draft, confirmed, cancelled; `quote_id` unique; `invoice_entity_id`, `invoice_document_id` unique FK), lines as a snapshot of the quote. Frozen after confirm. `invoice_document_id` goes from null to a value once. An invoiced order cannot be cancelled.
- 014_purchase_orders: `purchase_orders` (draft, submitted, approved, rejected, cancelled; created_by, submitted_by, approved_by; CHECK approver differs from creator and submitter), lines with agreed `unit_price_minor`, frozen from submit. Receiving status is derived.
- 015_stock: append-only `stock_movements` (receipt, issue, adjustment; non-zero delta; reason required for issue and adjustment; no future dates; trigger blocks UPDATE, DELETE, TRUNCATE). On hand is a computed sum. No value columns.
- 016_goods_receipts: `goods_receipts`, `goods_receipt_lines`, trigger keeps received at or below ordered (lock the PO line), `bill_document_id` unique, null to value once.
- 017_projects: `projects` (code unique, status, budget_minor null stays null), `purchase_orders.project_id` (draft-editable, guard replaced with CREATE OR REPLACE). 018_project_documents: append-only `project_documents(document_id, project_id, entity_id)` allowed only for a bill or expense that is still a draft (not posted, not voided) and an active project. Built in 4.5, see decisions.md.

## Linkage to accounting

- Order to invoice: `convertOrderToInvoice` needs `journalPost`, locks the order, builds items from the order lines, calls `createDocument` (kind invoice, the order's account and deal), then sets the link and audits. One invoice per order, no partial invoicing. A retry with the same `requestId` returns the same invoice. Another `requestId` on a linked order is 409. Sample entities only, as `createDocument` enforces. The invoice is a draft and still needs post.
- Receipt to bill: `billReceipt` needs `journalPost`, locks the receipt, items are receipt quantity times PO price (exact), calls `createDocument` (kind bill, supplier from the PO), sets `bill_document_id`, and tags the project in the same transaction when the PO has one. One bill per receipt. The bill still needs approval by someone else and then post.

## Stock rules

- Movement log only. A per-item advisory lock (`NS_STOCK`) serializes the sum and the insert, taken in hash order.
- Negative stock is refused for tracked items (a rule, recorded as a decision). Receiving a PO line for a tracked item writes a receipt movement in the same transaction. Archived items may get issues and adjustments but cannot go on new lines.
- No outbound against sales orders yet. Use a manual issue with a reason.
- Built in 4.4: the insert trigger also checks the item tracks stock (FOR SHARE), the date (at most one day past the UTC date, the service checks the exact company date) and on hand (under the same advisory lock, namespace 30203, key hashtext of the item id text). `locks.ts` holds `NS_STOCK` and `lockStockItems`. `recordReceiptMovements(t, actor, lines[{itemId, qtyMilli, receiptLineId, occurredOn}], today)` needs `purchasingWrite`, validates all lines, takes the stock lock of every item in hash order, then writes. Each movement gets a random request id, and a second movement for one receipt line is 409 (checked after the lock, and a unique violation maps to 409). The single-line write is internal and throws a programming error if its item was not locked. 4.3b acceptance: item validation in the receive must not take item row locks before this call. The insert trigger takes the advisory lock before the item row.

## Projects

- Actual = sum of `net_minor` of tagged bills and expenses that are posted, not voided and live as of the date (aging rule). Tax excluded. Receipts and bill payments never count. Draft or approved but unposted tagged documents show as Pending, never inside actual. Variance is budget minus actual, only when a budget is set. Sample entities are included with a badge. A posted untagged bill can never join a project.

## UI and routes

- One `operations` page, sidebar label Operations. Tabs by capability: items, suppliers, quotes, orders, purchasing, stock, projects. Sales reps see items, quotes and orders only. Routes `#/operations/<tab>` and `#/operations/<tab>/<uuid>`. Details open as dialogs. Folder `src/features/operations/`. API under `/api/operations/...`.

## Lock order

1. The business row (quote, order, PO, project) `FOR UPDATE`.
2. Conversion: that row, then `createDocument` locks, then the document insert, then the link update.
3. Receive: PO, PO lines by id, item advisory locks in hash order, then the counter (taken when the receipt row is inserted, because the receipt carries its number and a movement needs a receipt line), the receipt and lines, then the movements. Changed in 4.3b.
4. Tagging: the document `FOR UPDATE`, then the project `FOR SHARE`.
5. Stock adjust: the item advisory lock, then the item row FOR SHARE (taken by the insert trigger). An item edit that changes `tracks_stock` or `uom` takes the advisory lock first, then the row FOR UPDATE, so the order is the same.

## PostgreSQL race tests (skipped locally, listed in postgres-checks.md)

Parallel conversions of one order (same and different request IDs); parallel bills of one receipt; parallel quote to order; over-receipt; negative stock; receive racing adjust in opposite orders (no deadlock); approve racing cancel on a PO; tag racing post; unique gapless numbers under parallel sends; `tracks_stock` change racing a first movement; a contact added to a supplier-only account racing a flag flip (done in 4.1b); tax rate or mapping change racing a conversion.

## Notes for later slices

- 4.4 freezes `tracks_stock` and `uom` once a movement exists, in `updateItem` and also with a trigger on `items` that checks `stock_movements`, so a direct write cannot get around it. The migration 015 trigger must lock against a first movement (the PG race test above).
- Line totals (`qty_milli * unit_price_minor / 1000`) are computed with BigInt in the server or `numeric` in SQL, never JS numbers. The product can reach about 1e26, far past 2^53.

## Slice order

4.1a Items, 4.1b Supplier view, 4.2a Quotes, 4.2b Sales orders and invoicing, 4.3a Purchase orders, 4.4 Stock, 4.3b Receiving and bills, 4.5a Projects, 4.5b Tagging and actuals, 4.6 Customer 360, Overview and Phase 4 docs. Receiving needs stock, so 4.4 comes before 4.3b.

## Open questions added by Phase 4

Who approves purchase orders and any value threshold. Over-receipt tolerance and closing a PO short. Whether a voided invoice lets the order be invoiced again, and partial invoicing (both blocked for now, the order says a new invoice needs an owner decision). Negative stock policy and who adjusts stock. Stock outbound against orders, supplier returns, several locations, unit conversion. Rounding of a line when quantity times price needs it. Tax on PO prices and whether non-recoverable input tax counts in project actuals. Whether operations may see project actuals. Project budget categories and whether tagging after posting is ever allowed. Official numbering for quotes, orders and POs. Quote validity, discounts and customer prices.
