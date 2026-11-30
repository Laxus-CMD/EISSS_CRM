import { X } from 'lucide-react'
import { UNAVAILABLE_METRICS, territoryName, type Selection } from '@/features/territory/model'
import { fmtM, fmtPct } from '@/features/territory/scales'
import type { TerritoryRow, TerritoryView } from '@/features/territory/view'
import { cn } from '@/lib/cn'

/** Target against actual on one scale: the actual as a bar, the target as a tick. */
function TargetActual({ row }: { row: TerritoryRow }) {
  const scaleTo = Math.max(row.targetM, row.actualM, 1) * 1.08
  const actual = (Math.max(row.actualM, 0) / scaleTo) * 100
  const target = (row.targetM / scaleTo) * 100
  return (
    <div role="img" aria-label={`Actual ${fmtM(row.actualM)} against a target of ${fmtM(row.targetM)}`} className="mt-4">
      <div className="relative h-3 rounded-full bg-chart-track">
        <span
          className="bar-grow absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${actual}%`, background: 'linear-gradient(90deg, color-mix(in srgb, var(--color-chart) 45%, transparent), var(--color-chart))', boxShadow: '0 0 14px color-mix(in srgb, var(--color-chart) 38%, transparent)' }}
        />
        <span className="absolute -top-1.5 -bottom-1.5 w-[2px] rounded-full bg-ink" style={{ left: `calc(${target}% - 1px)` }} />
      </div>
      <div className="num mt-2 flex justify-between text-[11.5px] text-faint">
        <span>₱0</span>
        <span>Target {fmtM(row.targetM)}</span>
      </div>
    </div>
  )
}

/** What the reported and calculated attainment say, and the flag when they differ. */
function Attainment({ row }: { row: TerritoryRow }) {
  const { check } = row
  return (
    <div>
      <p className="num text-[44px] leading-none font-medium tracking-[-0.04em]">{row.attainmentPct === null ? 'n/a' : `${Math.round(row.attainmentPct)}%`}</p>
      <p className="mt-2 text-xs text-faint">{row.attainmentSource === 'reported' ? 'Attainment, as reported' : row.attainmentSource === 'calculated' ? 'Attainment, calculated (none reported)' : 'No attainment: no target'}</p>
      {check.discrepancy ? (
        <p role="note" className="well mt-3 px-3 py-2.5 text-[12px] leading-snug text-muted">
          <span className="font-medium text-warn">Needs checking.</span> Reported {fmtPct(check.reportedPct)}; the rounded figures give {fmtPct(check.computedPct)}.{' '}
          {check.withinRounding ? 'The reported figure is within what rounding could explain, but it is not confirmed.' : 'Rounding alone does not explain the difference.'} Shown as reported.
        </p>
      ) : null}
    </div>
  )
}

/**
 * The panel beside the map. Nationwide by default; a territory when one is selected. Each figure is
 * that territory's own row or the nationwide line as reported, never a share of one by assumption.
 */
export function TerritoryPanel({ view, selection, onSelect }: { view: TerritoryView; selection: Selection; onSelect: (s: Selection) => void }) {
  const f = view.focus
  const national = selection === 'all'
  const label = national ? 'Nationwide' : `${selection} · ${territoryName(selection)}`
  return (
    <section aria-label="Territory intelligence" className="panel flex h-full flex-col p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-medium tracking-[-0.01em]">{label}</h2>
          <p className="mt-1 text-xs text-faint">
            {view.snapshot.periodLabel} · {view.snapshot.basis}
          </p>
        </div>
        {!national ? (
          <button type="button" onClick={() => onSelect('all')} className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-muted transition-colors duration-[var(--dur-hover)] hover:bg-interactive hover:text-ink">
            <X className="size-3.5" aria-hidden="true" />
            Nationwide
          </button>
        ) : null}
      </div>

      {!f.present ? (
        <p role="note" className="well px-4 py-3 text-[13px] leading-relaxed text-muted">
          This snapshot has no figures for {label}. Nothing is shown rather than a zero.
        </p>
      ) : null}

      {f.present ? (
        <>
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <p className="text-[13px] text-muted">Actual sales</p>
          <p className="num mt-2 text-[34px] leading-none font-medium tracking-[-0.04em]">{fmtM(f.actualM)}</p>
          <p className="mt-2 text-xs text-faint">of {fmtM(f.targetM)} target</p>
        </div>
        <Attainment row={f} />
      </div>

      <TargetActual row={f} />

      <dl className="rule m-0 mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t pt-5 text-[13px]">
        <div>
          <dt className="text-xs text-muted">Sales target</dt>
          <dd className="num m-0 mt-1 font-medium">{fmtM(f.targetM)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Remaining target</dt>
          <dd className="num m-0 mt-1 font-medium">{f.remainingM > 0 ? fmtM(f.remainingM) : `None (${fmtM(-f.remainingM)} over)`}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{national ? 'Share of nationwide' : 'Contribution to nationwide sales'}</dt>
          <dd className="num m-0 mt-1 font-medium">{national ? '100%' : f.contributionPct === null ? 'n/a' : `${f.contributionPct.toFixed(1)}%`}</dd>
          <dd className="m-0 text-[11px] text-faint">{national ? '' : 'Calculated from this snapshot'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Source</dt>
          <dd className="m-0 mt-1 text-xs leading-snug text-muted">{view.snapshot.source}</dd>
        </div>
      </dl>
        </>
      ) : null}

      {national ? (
        <div className="rule mt-6 border-t pt-5">
          <h3 className="mb-3 text-[13px] font-medium">Territories</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {view.rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onSelect(r.id)} className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left text-[13px] transition-colors duration-[var(--dur-hover)] hover:bg-interactive/60">
                  <span className="mono w-9 text-faint">{r.id}</span>
                  <span className="min-w-0 flex-1 truncate">{territoryName(r.id)}</span>
                  <span className="num text-muted">{r.present ? fmtM(r.actualM) : 'No figures'}</span>
                  <span className={cn('num w-12 text-right', r.check.discrepancy && 'text-warn')}>{r.present ? fmtPct(r.attainmentPct) : ''}</span>
                </button>
              </li>
            ))}
            <li className="flex items-center gap-3 px-2 py-2 text-[13px] text-faint">
              <span className="mono w-9">—</span>
              <span className="min-w-0 flex-1">Unassigned</span>
              <span className="num">{fmtM(view.unassigned.actualM)}</span>
              <span className="w-12" />
            </li>
          </ul>
          {!view.nationwide.sumsMatchReport ? (
            <p role="note" className="well mt-3 px-3 py-2.5 text-[12px] leading-snug text-muted">
              <span className="font-medium text-warn">Needs checking.</span> The territory rows do not add up to the nationwide line as reported. Both are shown as given.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="rule mt-6 border-t pt-5">
        <h3 className="mb-2 text-[13px] font-medium">Related commercial records</h3>
        <p className="text-xs leading-relaxed text-faint">
          None can be filtered by territory yet. {UNAVAILABLE_METRICS.map((m) => m.label.toLowerCase()).join(', ')} are not shown here, because the records behind them carry no territory.
        </p>
      </div>
    </section>
  )
}
