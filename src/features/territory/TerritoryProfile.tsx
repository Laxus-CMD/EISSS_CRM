import { formatPeso } from '@shared/money'
import { BarList } from '@/components/charts/BarList'
import { Card } from '@/components/ui/Card'
import { Pill } from '@/components/ui/Chip'
import { DISCIPLINE_LABEL } from '@/features/pursuits/filters'
import { trackerHref, type Conversion, type CustomerProfile, type Period, type RegionProfile, type TerritoryProfile } from '@/features/territory/live'
import type { TerritoryId } from '@/features/territory/model'
import { routeHref } from '@/lib/route'

const periodWord = (p: Period) => (p === 'FY' ? 'full year' : p)
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`
const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`

/** Said once on each card when the reader sees only some customers, so a total is never taken for the whole territory. */
function ScopeNote({ complete }: { complete: boolean }) {
  return complete ? null : (
    <p role="note" className="well px-4 py-2.5 text-[13px] text-muted">
      Your own scope: these figures cover only the customers you may read.
    </p>
  )
}

/**
 * Sales activity: of the pursuits created in the period, how many got a customer PO. "Got a PO" is
 * the rule the system already applies before a pursuit may move into the PO stage (a linked order
 * that is not cancelled, with a customer PO number and date), so the card agrees with the board.
 * It is about paperwork received; booked sales stay confirmed orders by customer PO date, above.
 */
export function ConversionCard({ c, id, year, period }: { c: Conversion; id: TerritoryId; year: number; period: Period }) {
  const when = `${periodWord(period)} ${year}`
  const parts = [
    { key: 'po', label: 'Got a PO', n: c.withPo, bar: 'bg-good' },
    { key: 'going', label: 'In progress', n: c.inProgress, bar: 'bg-chart' },
    { key: 'lost', label: 'Lost', n: c.lost, bar: 'bg-faint/60' },
  ]
  return (
    <Card aria-label="Sales activity" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-medium tracking-[-0.01em]">Sales activity · pursuit to PO</h2>
          <p className="mt-1 text-[13px] text-muted">Pursuits created in {when}, and what became of them.</p>
        </div>
        <a className="text-[13px] text-accent hover:underline" href={trackerHref(id, year)}>
          Open these pursuits
        </a>
      </div>

      {c.created === 0 ? (
        <p className="text-[13px] text-muted">No pursuits were created in {when}.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              <p className="num text-[40px] leading-none font-medium tracking-[-0.04em]" aria-label={`Conversion ${pct(c.conversionPct ?? 0)}`}>
                {pct(c.conversionPct ?? 0)}
              </p>
              <p className="mt-2 text-[13px] text-muted">
                got a customer PO · {c.withPo.toLocaleString()} of {plural(c.created, 'pursuit')}
              </p>
            </div>
          </div>

          <div>
            <div
              role="img"
              aria-label={`Of ${plural(c.created, 'pursuit')}: ${c.withPo} got a PO, ${c.inProgress} in progress, ${c.lost} lost`}
              className="flex h-2.5 overflow-hidden rounded-full bg-chart-track"
            >
              {parts.map((x) => (x.n > 0 ? <span key={x.key} className={`h-full ${x.bar}`} style={{ width: `${(x.n / c.created) * 100}%` }} /> : null))}
            </div>
            <ul className="m-0 mt-3 flex list-none flex-wrap gap-x-6 gap-y-1.5 p-0 text-[13px]">
              {parts.map((x) => (
                <li key={x.key} className="flex items-center gap-2">
                  <i aria-hidden="true" className={`size-2 rounded-[3px] ${x.bar}`} />
                  <span className="text-muted">{x.label}</span>
                  <b className="num font-medium">{x.n.toLocaleString()}</b>
                </li>
              ))}
            </ul>
          </div>

          <dl className="m-0 grid gap-x-8 gap-y-3 text-[13px] sm:grid-cols-3">
            <div>
              <dt className="text-muted">Median time to a PO</dt>
              <dd className="num m-0 mt-1 text-[15px] font-medium">{c.medianDaysToPo === null ? '—' : `${c.medianDaysToPo} ${c.medianDaysToPo === 1 ? 'day' : 'days'}`}</dd>
              {c.medianDaysToPo === null ? <dd className="m-0 mt-0.5 text-xs text-faint">No pursuit has a PO yet.</dd> : null}
            </div>
            <div>
              <dt className="text-muted">Estimated value created</dt>
              <dd className="num m-0 mt-1 text-[15px] font-medium">{c.createdWithAmount ? formatPeso(c.createdEstimateMinor) : 'No estimates'}</dd>
              {c.createdWithAmount < c.created ? (
                <dd className="m-0 mt-0.5 text-xs text-faint">
                  {c.createdWithAmount} of {c.created} have an estimate
                </dd>
              ) : null}
            </div>
            <div>
              <dt className="text-muted">Estimated value that got a PO</dt>
              <dd className="num m-0 mt-1 text-[15px] font-medium">{c.poWithAmount ? formatPeso(c.poEstimateMinor) : c.withPo ? 'No estimates' : '—'}</dd>
              {c.withPo > 0 && c.poWithAmount < c.withPo ? (
                <dd className="m-0 mt-0.5 text-xs text-faint">
                  {c.poWithAmount} of {c.withPo} have an estimate
                </dd>
              ) : null}
            </div>
          </dl>
        </>
      )}

      <p className="text-xs leading-relaxed text-faint">
        A PO means the pursuit has an order that is not cancelled, with a customer PO number and date: the rule for moving a pursuit to the PO stage. Values are the pursuits&apos; own estimates, not sales. Booked sales count confirmed orders only.
      </p>
    </Card>
  )
}

/** Who the territory's customers are: how many are active, the largest, and what they are buying. */
export function CustomerProfileCard({ c, complete, period }: { c: CustomerProfile; complete: boolean; period: Period }) {
  const stat = (label: string, value: number, note?: string) => (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="num m-0 mt-1 text-[22px] leading-none font-medium tracking-[-0.02em]">{value.toLocaleString()}</dd>
      {note ? <dd className="m-0 mt-1 text-xs text-faint">{note}</dd> : null}
    </div>
  )
  return (
    <Card aria-label="Customer profile" className="flex flex-col gap-5">
      <div>
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">Customer profile</h2>
        <p className="mt-1 text-[13px] text-muted">Open customer accounts in this territory.</p>
      </div>
      <ScopeNote complete={complete} />

      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-4 text-[13px]">
        {stat('Customers', c.total)}
        {stat('With open pursuits', c.withOpenPursuit)}
        {stat(`Booked in ${periodWord(period)}`, c.withBookedSales)}
        {stat('No activity', c.quiet, 'No open pursuit, no booked sales')}
      </dl>

      <section aria-label="Largest customers" className="rule border-t pt-4">
        <h3 className="mb-2 text-[13px] font-medium">Largest customers</h3>
        {c.top.length === 0 ? (
          <p className="text-[13px] text-muted">No customer has booked sales or an open pursuit.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line/50 p-0">
            {c.top.map((x) => (
              <li key={x.id} className="flex items-baseline justify-between gap-3 py-2 text-[13px]">
                <span className="min-w-0">
                  <a className="block truncate font-medium text-accent hover:underline" href={routeHref({ page: 'accounts', id: x.id })}>
                    {x.name}
                  </a>
                  <span className="text-xs text-faint">
                    Region {x.regionCode} · {plural(x.openPursuits, 'open pursuit')}
                  </span>
                </span>
                <span className="num shrink-0 text-right">
                  <span className="block font-medium">{formatPeso(x.bookedMinor)}</span>
                  <span className="block text-xs text-faint">{x.pipelineMinor ? `${formatPeso(x.pipelineMinor)} estimated` : 'No estimate'}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-faint">Booked sales are for {periodWord(period)}. The estimate is the open pipeline, not sales.</p>
      </section>

      <section aria-label="Pipeline by discipline" className="rule border-t pt-4">
        <h3 className="mb-2 text-[13px] font-medium">What they are buying</h3>
        {c.disciplines.length === 0 ? (
          <p className="text-[13px] text-muted">No open pursuit has line items yet.</p>
        ) : (
          <BarList
            label="Estimated open pipeline by discipline"
            rows={c.disciplines.map((d) => ({
              id: d.discipline,
              label: DISCIPLINE_LABEL[d.discipline] ?? d.discipline,
              value: d.estimateMinor,
              valueLabel: formatPeso(d.estimateMinor),
              meta: plural(d.pursuits, 'pursuit'),
            }))}
          />
        )}
        <p className="mt-2 text-xs text-faint">Open pipeline at its estimates, from pursuit line items. A pursuit with no lines is not counted.</p>
      </section>
    </Card>
  )
}

/** The regions that make up the territory, each with its customers, pipeline and booked sales. They add up to the cards above. */
export function LocationsCard({ regions, id, name, year, period }: { regions: RegionProfile[]; id: TerritoryId; name: string; year: number; period: Period }) {
  const sum = (f: (r: RegionProfile) => number) => regions.reduce((a, r) => a + f(r), 0)
  const provisional = regions.some((r) => r.provisional)
  const withEstimates = sum((r) => r.pipelineWithAmount) > 0
  return (
    <Card aria-label="Locations" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">
          Locations · {id} {name}
          {provisional ? (
            <>
              {' '}
              <Pill tone="warn">Provisional regions</Pill>
            </>
          ) : null}
        </h2>
        <span className="num text-xs text-faint">{plural(regions.length, 'region')}</span>
      </div>
      {regions.length === 0 ? (
        <p className="text-[13px] text-muted">No regions are set up for this territory.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="dt min-w-[520px]">
            <caption className="sr-only">
              Regions of {name}, with customers, open pursuits, estimated pipeline and booked sales for {periodWord(period)} {year}
            </caption>
            <thead>
              <tr>
                <th scope="col">Region</th>
                <th scope="col" className="r">
                  Customers
                </th>
                <th scope="col" className="r">
                  Open pursuits
                </th>
                <th scope="col" className="r">
                  Estimated pipeline
                </th>
                <th scope="col" className="r">
                  Booked, {periodWord(period)}
                </th>
              </tr>
            </thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.id} className={r.customers === 0 ? 'text-muted' : undefined}>
                  <th scope="row" className="!font-normal">
                    <a className="text-accent hover:underline" href={trackerHref(id, null, { regionId: r.id })}>
                      {r.code} · {r.name}
                    </a>
                  </th>
                  <td className="r tabular-nums">{r.customers}</td>
                  <td className="r tabular-nums">{r.openPursuits}</td>
                  <td className="r tabular-nums">{r.pipelineWithAmount ? formatPeso(r.pipelineMinor) : r.openPursuits ? 'No estimates' : '—'}</td>
                  <td className="r tabular-nums">{r.bookedOrders ? formatPeso(r.bookedMinor) : '—'}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="font-medium !border-b-0">
                  {name}
                </th>
                <td className="r font-medium tabular-nums">{sum((r) => r.customers)}</td>
                <td className="r font-medium tabular-nums">{sum((r) => r.openPursuits)}</td>
                <td className="r font-medium tabular-nums">{withEstimates ? formatPeso(sum((r) => r.pipelineMinor)) : '—'}</td>
                <td className="r font-medium tabular-nums">{sum((r) => r.bookedOrders) ? formatPeso(sum((r) => r.bookedMinor)) : '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-faint">
        {provisional ? 'Region boundaries are provisional and not confirmed as the EISSS sales boundary. ' : ''}A customer belongs to the region set on its account. Choose a region to open the pursuits tracker filtered to it.
      </p>
    </Card>
  )
}

export type { TerritoryProfile }
