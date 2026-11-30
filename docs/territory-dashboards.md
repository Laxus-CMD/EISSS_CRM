# Territories navigation and dashboards: record

Builds on docs/territory-intelligence.md and docs/sales-pursuits-plan.md. Public repository: invented figures only.

## What it is
- **Territories** is a top-level sidebar item. Expanded, it lists the territories the person may open (TL1 Luzon, TL2 Visayas, TL3 Mindanao). The one whose dashboard is open is highlighted.
- **Landing** (`#/territory`): the Philippines map, the live company rollup and, for company-wide reporting roles, the historical snapshot. Choosing a territory on the map, in the controls, on the comparison chart or in the sidebar opens `#/territory/<slug>`. The map keeps outlining the territory last opened.
- **Dashboard** (`#/territory/<slug>?year=&period=`): one layout for all three. Header (year, quarter, View pursuits), quota progress with one bar, pipeline by stage with links into the tracker, follow-ups linked to their pursuits, sales mix with category attainment only where a category target exists. The period is in the address so it can be bookmarked.
- **Missing versus zero:** no target reads "No target is set" with no bar and no percentage; zero booked sales shows as 0.00. Pipeline estimates are labelled "not sales".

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
