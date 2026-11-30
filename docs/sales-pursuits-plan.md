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

## Resume point

Territory Intelligence is committed (`82fc8eb`). The next step is phase A, migration 019. Nothing of Sales Pursuits exists in the code yet.
