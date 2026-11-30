# Sales Pursuits: design, phases and open decisions

Status: design reviewed by ARA (PROCEED WITH CONDITIONS). Nothing in this plan is built yet. This file is the record to resume from.

All figures, targets, thresholds and snapshots in tracked files must be **synthetic**. The repository and the GitHub Pages demo are public. Real targets and snapshots belong in approved private server-side storage only.

## What it is

A working view under CRM: **Sales Lead → Budgetary → RFQ → PO**, as a board and a searchable table over the same records, with a chat-style thread per pursuit, combined filters, and links to the territory dashboards (`#/territory/<slug>`).

## Decisions taken in the design

1. **Extend `deals`; no separate pursuits table.** A second table would duplicate the account link, owner, amount, close date, versioning, audit, and the `deal_id` links on quotes, sales orders and activities.
2. **Stages** stay `deal_stages` rows (editable by `stagesManage`; the board keys on stage ids and positions, never names). Sales Lead, Budgetary, RFQ and PO are four **open** stages. The unique won and lost stages stay. The existing seed names map by an explicit, reversible data migration (Qualify → Sales Lead, Proposal → Budgetary, Negotiation → RFQ; PO is added).
3. **Territory and region:** `territories` (TL1 to TL3) and `regions` (each with a required territory, so territory is derived and cannot disagree). The assignment lives on the **account** (`accounts.region_id`, nullable). A deal inherits it by join. No backfill: every existing account starts **Unassigned**, shown explicitly and never as zero. The map's province assignment stays provisional.
4. **Line items:** a new `pursuit_lines` table (optional item link, discipline, estimate, expected margin). Not `quote_lines`, which belong to a frozen document. Discipline is one value per line, so a pursuit can carry several. Quota category is a separate nullable column.
5. **Thread:** a new append-only `pursuit_thread` (posts and stage changes). Stage changes are written by a database trigger in the same transaction as the move, so no code path can skip or forge one. Posting follows `accountsWrite` row scope.
6. **Booking has one source: a confirmed sales order.** A pursuit never books itself. Customer PO number and date go on `sales_orders` (new `customer_po_*` columns, editable on a draft and frozen at confirm, so the freeze trigger must be edited deliberately). Booked sales are credited to the quarter containing the customer PO date, in the company time zone. Customer POs are distinct from internal purchase orders. A pursuit's estimate is excluded once it has a confirmed order, so the two cannot add.
7. **Targets** live in a protected `quota_targets` table (year, period, scope, optional category) with no default rows; a missing target shows "no target", never zero. Category attainment appears only where a category target exists. The label "Product / Project" is configuration.
8. **Access:** deals follow the account's row scope. Every endpoint and aggregate reuses the one shared WHERE builder. Two new capabilities: `territoryRead` (company rollup and snapshots, with `accountsRead: all`) and `targetsWrite`. A scope-limited reader sees totals for their own scope, labelled "your scope", never a company percentage.
9. **Routes:** a new page `pursuits` in the workspace group after Leads; `#/deals` stays as an alias; shared filters live in the URL query so the territory page can deep-link into the tracker.

## Phases (each ends with a CRA review before the next)

- **A. Data and access:** migrations 019 to 022 (territories, regions and `accounts.region_id`; stage mapping, winnability, `pursuit_lines`, classification config; customer PO columns, line quota category and the order-freeze trigger edit; targets, snapshots and the thread with its trigger), plus the two capabilities. Verified by migration up and down on seeded legacy data, trigger tests and a scope matrix.
- **B. Tracker and thread:** `server/core/pursuits`, one list endpoint with combined filters, sort and group (a pursuit appears once however many lines match), the board, table, filters and thread, the `#/deals` alias, demo parity.
- **C. Dashboards:** the single booking definition, the territory dashboard and company rollup, links from the territory page. Verified by the booking invariants (booked credit only from confirmed orders; customer PO date set and frozen; categories plus unclassified equal the total; estimate excluded where an order exists; quarter boundary at midnight in Manila time; a cancelled order drops out) and a scope test on every aggregate.

## Decisions only the owner can make

| | Decision | Needed before |
|---|---|---|
| D1 | Is PO an open stage ("PO expected") or the same as Won? Recommended: open; booking only from a confirmed order. | live use |
| D2 | May a deal override its account's region? Recommended: no. | phase A |
| D3 | EISSS's own territory and region definition, including Masbate, Palawan, the two Mindoros, Marinduque and Romblon. | live reporting |
| D4 | Product profitability: catalog rating or the line's expected margin, and the thresholds. | classification |
| D5 | Customer amount tier: pursuit amount or cumulative customer sales, the period, the peso thresholds. | classification |
| D6 | The discipline list as given: Automation, Electrical, Mechanical, Asset Optimization / Digitalization. Confirm. | phase A |
| D7 | Must every confirmed order carry a customer PO? What happens to orders confirmed before the change (they stay empty, never defaulted)? | phase C |
| D8 | Who may read targets and the company rollup. | live reporting |

**Blocker for live reporting:** the annual and quarterly territory targets and the company category targets (Product / Project, Services, Trading) were described as supplied earlier, but they were not received in the working session, so none is stored or assumed. The storage and the logic can ship empty. No live quota progress is valid until the owner supplies the figures through the approved private store.

## Progress

- **Phase A (data and access model): built and verified, committed.** Migrations 019 to 022, the territoryRead and targetsWrite capabilities, the deal service now naming the actor for stage moves, 33 database tests. CRA: pass with warnings, nothing blocking. Verified sequentially with one worker: typecheck, lint, builds and every test slice exit 0 (62 files, 996 tests). Not run: the Postgres-backed mode (test:pg), which needs a PostgreSQL server.
- **Not done in phase A, on purpose:** the live stages are not renamed (decision D1); no route reads targets, snapshots or the booking views; quota category and region are not yet writable through the API; no account has a region.

## Carried into phase B and C (from the phase A review)

1. **Confirmed orders with no customer PO are never booked, and their PO is frozen.** The view sales_confirmed_without_po lists them with amounts so the gap is visible. The owner must decide (D7): require a PO at confirm, or an audited one-time way to set it. Calendar quarters are assumed; confirm they are not fiscal.
2. Use count(DISTINCT order_id) with sales_booked: it returns a row per order and category.
3. Return customer_po_date with to_char, as the deal service does, so the driver cannot shift the day.
4. Confirm sample data cannot enter booked totals (the view has no is_sample or archived-account filter).
5. Targets are in centavos and snapshots in millions: convert explicitly in phase C. Add audit entries to every target and snapshot write.
6. quota_category has no writer yet: copy it from the item onto the order line when the line is made.
7. Server routes for territory data must re-check canSeeTerritory and the account row scope.

- **Phase B1 (the tracker's server): built and verified, committed.** `GET /api/pursuits` (combined filters, sort, group, paging, and per-stage counts and value under the same filters), `GET /api/pursuits/:id`, `PUT /:id/lines`, the thread (`GET` and `POST /:id/thread`), `GET /api/regions`, `PUT /api/accounts/:id/region`, and winnability on deals. Index migration 023. 56 new tests. CRA: pass with warnings; its three recommended fixes (a false "unclassified" discipline, fractional thresholds, a thread that hid its newest entries) and the cheap ones (archived re-check after the lock, winnability in the create audit, boundary, time-zone and archived-write tests) are in. Verified sequentially with one worker: typecheck, lint and every server slice exit 0 (39 server and shared files).
- **Checked against the code during the review:** follow-ups use exactly the account row rule, so they cannot leak more than the account does; quotes and orders are withheld unless the person has salesRead; stage moves still go only through `PATCH /api/deals/:id`, so the database always logs them; the index on `sales_orders(deal_id)` and `quotes(deal_id)` was missing and is added in 023.

## Carried into B2 (screens)

1. Replacing lines does not bump the deal version, so two editors at once is last-writer-wins. The screen must reload before saving and say so.
2. The thread shows the latest 500 entries; add paging if a thread ever needs more.
3. The account payload has no region field yet: the screen reads region and territory from the pursuit, and needs the account picker to use `PUT /api/accounts/:id/region`.
4. Operations cannot set a region on a supplier-only account (it uses the sales edit rule). Supplier accounts are not pursuit customers, so this is acceptable unless the owner says otherwise.
5. Measure the list with `EXPLAIN ANALYZE` at several thousand deals before phase C; if slow, replace the per-row subqueries with one aggregate join per page. The board totals and rows are separate statements, so under heavy concurrent writes they can differ by a moment: take them in one snapshot in phase C.

## Resume point

Phase B1 is committed. Next: phase B2, the screens: the Sales Pursuits page (board and searchable table over the same rows, with a shared filter bar and the date-basis control), the pursuit detail with lines and the thread, region assignment on accounts, the `#/deals` alias, and demo parity. The stage rename still waits for D1.
