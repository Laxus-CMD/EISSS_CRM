# Territories navigation and dashboards: record

Builds on docs/territory-intelligence.md and docs/sales-pursuits-plan.md. Public repository: invented figures only.

## What it is
- **Territories** is a top-level sidebar item. Expanded, it lists the territories the person may open (TL1 Luzon, TL2 Visayas, TL3 Mindanao). The one whose dashboard is open is highlighted.
- **Landing** (`#/territory`): the Philippines map, the live company rollup and, for company-wide reporting roles, the historical snapshot. Choosing a territory on the map, in the controls, on the comparison chart or in the sidebar opens `#/territory/<slug>`. The map keeps outlining the territory last opened.
- **Dashboard** (`#/territory/<slug>?year=&period=`): one layout for all three. Header (year, quarter, View pursuits), quota progress with one bar, pipeline by stage with links into the tracker, follow-ups linked to their pursuits, sales mix with category attainment only where a category target exists. The period is in the address so it can be bookmarked.
- **Missing versus zero:** no target reads "No target is set" with no bar and no percentage; zero booked sales shows as 0.00. Pipeline estimates are labelled "not sales".

## Territory profile: regions, customers, sales activity
`GET /api/territory/profile?territory=TL1&year=&period=` (server/core/territory/profile.ts) feeds three cards under the figures above. It loads on its own, so a failed profile never hides the quota, pipeline or follow-ups. It follows the same row rules as the overview (a person's figures cover only the customers they may read), leaves out sample records, and is refused with the same 403 for a territory the person cannot open.
- **Locations:** every region of the territory, including one with no customer yet. Per region: customers, open pursuits, estimated pipeline and booked sales for the period. The regions add up to the Quota and Pipeline cards (a test checks it for every period). A region links to the tracker filtered to it. Regions are provisional (decisions.md, 2026-11-30); the card says so while any region is.
- **Customer profile:** open customer accounts (not suppliers, archived or sample). Counts of customers with an open pursuit, with booked sales in the period, and with neither ("No activity"). The five largest by booked sales, then estimated pipeline, with links to the account. The open pipeline by discipline, from pursuit line items (a pursuit with no lines is not counted; a line with no discipline is Unclassified). **Not built: customer tiers.** The thresholds are owner configuration and are empty by default, so no tier is assumed (sales-pursuits-plan.md, D5).
- **Sales activity, pursuit to PO:** of the pursuits created in the year and quarter (company time zone), how many **got a PO**, were **lost** without one, or are **in progress**, the conversion rate, the median days from creation to the earliest customer PO date, and the estimated value created and the estimated value that got a PO. No pursuits created reads "No pursuits were created", never 0%; pursuits created and none with a PO reads 0% with no median.
- **What "got a PO" means:** the pursuit has a linked order that is not cancelled and carries a customer PO number and date. This is the rule that already gates moving a pursuit into the PO stage (`assertMoveAllowed`), so the card agrees with the board. It counts a **draft** order, and it is a statement about paperwork received, not about booked sales: booked sales stay confirmed orders by customer PO date. Whether a draft order should count is already an open owner question (crm-lifecycle-plan.md).

## Access rule (decision)
There is no per-territory grant. A company-wide reader (territoryRead over every account) opens all three. Anyone else opens a territory only where they can read at least one non-archived account that has a region in it; everything on the dashboard is still limited to the accounts they can read. The server enforces it on `GET /api/territory/overview?territory=`, `/follow-ups` and `/access` (403 with no figures), so direct URLs are refused too. Targets and the historical snapshot stay with territoryRead. A customer with no region belongs to no territory and opens no dashboard.

## Verified
Typecheck, lint, frontend 30 files / 493 tests, server and shared 43 files / 692 tests, both builds, figure scan (only the known map geometry files), a 1440x900 screenshot with quota and pipeline above the fold. Tests cover: sidebar and map reach the same dashboard, the sidebar highlight, the 403 for a territory outside scope, missing target versus zero, category attainment only with a target, View pursuits and stage links carrying the territory, and the territory filter surviving Board and Table.

## Known gaps and owner decisions
- The per-territory reported-snapshot panel (reported against calculated attainment for one territory) is no longer reachable; the snapshot shows nationwide and in the comparison chart. Add a snapshot card to the dashboard for territoryRead readers if wanted.
- View pursuits and stage links carry the territory only (the tracker has no quarter filter).
- The sub-list is shown on the expanded desktop sidebar only. A person with no region-assigned customers sees an empty list and "No access" on every dashboard: an explicit empty state is a small addition.
- Whether to grey out territories a person cannot open on the landing map, and whether to add per-territory grants (a manager owning nothing in a territory cannot see it).
- Client default period uses UTC; the server uses the company time zone.
- Sales activity is a cohort of pursuits **created** in the period, so a pursuit created in Q3 that got its PO in Q4 counts in Q3. A "POs received in the period" flow figure is a different question and is not shown. Pursuits created before this system (or archived) are not in it.
- Archived pursuits are left out of the cohort, so a withdrawn pursuit does not lower the rate. Whether it should count as lost is an owner decision.
- Customer profile has no customer tier, no industry or size, and no revenue history beyond the selected period: the data model has none of those yet.
