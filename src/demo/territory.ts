import type { SnapshotResponse } from '@/features/territory/model'

/**
 * The demo's territory snapshot. Every figure here is invented for the demo. None is a company
 * figure: the real reporting snapshot is not in this repository and must never be added to it,
 * because the repository and this demo are public.
 *
 * It is built to exercise the page: one territory whose reported attainment does not match its
 * rounded figures (TL3: 19 of 30 calculates to 63%, the report says 61%), and a nationwide line that
 * is reported on its own.
 */
export const DEMO_TERRITORY_SNAPSHOTS: SnapshotResponse = {
  snapshots: [
    {
      id: 'demo-2026-h2',
      periodLabel: 'Demo period (synthetic)',
      basis: 'Year-to-date sales, million PHP',
      unit: 'PHP million',
      source: 'Invented for the demo. Not a company report.',
      asOf: null,
      synthetic: true,
      rows: [
        { territory: 'TL1', targetM: 125, actualM: 98, reportedPct: 78 },
        { territory: 'TL2', targetM: 60, actualM: 66, reportedPct: 110 },
        { territory: 'TL3', targetM: 30, actualM: 19, reportedPct: 61 },
      ],
      nationwide: { targetM: 215, actualM: 183, reportedPct: 85 },
    },
  ],
}
