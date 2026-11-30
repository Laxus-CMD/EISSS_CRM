# Territory Intelligence

A map-first page for sales by territory: TL1 Luzon, TL2 Visayas, TL3 Mindanao. Selection (in the URL, `#/territory/luzon`), reporting period and metric feed one derived view (`src/features/territory/view.ts`) that the map, the panel and the charts all read.

## What it shows, and where the numbers come from

Only a **historical reporting snapshot**: target, actual and the attainment as reported, per territory, in millions of pesos. It is not live CRM sales and is labelled that way everywhere. Reported attainment is stored and shown as given; the calculated figure sits beside it and a difference is flagged for checking, never reconciled silently. The nationwide line is reported on its own and is never split across territories.

The CRM has **no territory** on accounts, deals, invoices or projects, no coordinates, and no work-order records. So pipeline, receivables, work orders, customer accounts and every map marker layer are listed on the page as unavailable, with what each is waiting for (`src/features/territory/layers.ts`, `model.ts`). Nothing is estimated.

## Where the real snapshot must not go

This repository and the GitHub Pages demo are public, and the app bundle is served to anyone. **The company's real snapshot figures must not be committed, put in a test or fixture, or added to demo data.** The demo uses invented figures (`src/demo/territory.ts`), marked synthetic on screen. Real figures need server-side storage behind a permission, which is the first open decision below.

## Geometry

`scripts/geo/build-territories.mjs` turns geoBoundaries provinces (CC BY 3.0 IGO, attribution required and shown under the map) into three unified shapes with their islands, as small SVG path data, with provenance and the input file's SHA-256. Provinces are assigned by the Philippine Statistics Authority island groups. **That is not confirmed as LAXUS's own TL1 to TL3 definition.** Masbate, Palawan, Occidental and Oriental Mindoro, Marinduque and Romblon are Luzon by that convention and arguable.

The map is plain SVG with a CSS camera: three shapes need nothing heavier. MapLibre becomes worth its weight when there are hundreds of point markers, clustering, or detail that changes with zoom. Markers should then be stored as longitude and latitude and drawn through the same projection.

## Open decisions (need the owner)

1. **Where the real snapshot lives.** Recommended: a reporting-snapshot table (period, territory, target, actual, reported %, source, who and when) with a migration, an import limited to leadership or admin, and a read endpoint behind a capability, with audit entries. Until then the real build shows "not connected".
2. **Who may see it.** The page needs the new `territoryRead` capability together with reading every account (`canSeeTerritory`). By default that is director, finance approver and leadership; admin may set targets (`targetsWrite`) but reads nothing. These defaults are proposals for the owner to confirm (decision D8 in sales-pursuits-plan.md).
3. **The company's territory definition**, especially the six provinces above.
4. **Territory on records.** Territory-level pipeline, receivables and accounts need a territory on accounts (or a province or city), by migration, plus the same row scope as today: no total may cross what the person may read.
5. **A reported attainment that does not match its rounded figures.** In the supplied slide one territory reports an attainment that its own rounded target and actual do not reproduce. The page shows the reported figure with a flag for checking; confirm that is how it should read. (The figures themselves are kept out of this repository.)

## Status and resume point

Committed as 82fc8eb. Open decisions 1 to 5 above are still open; none blocks the demo. Next: Sales Pursuits, phase A (see docs/sales-pursuits-plan.md), which will add territory and region assignment on accounts and the protected targets store that the real snapshot needs.
