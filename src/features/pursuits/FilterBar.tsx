import { Search, SlidersHorizontal, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Field'
import { MultiSelect, type MultiOption } from '@/components/ui/MultiSelect'
import { DISCIPLINES, type DateBasis, type StageTotal, type TerritoryRegions } from '@/features/pursuits/api'
import { activeFilterCount, BASIS_LABEL, DISCIPLINE_LABEL, GROUP_LABEL, RATING_LABEL, SORT_LABEL, type GroupKey, type PursuitFilters, type SortKey } from '@/features/pursuits/filters'

const RATING_OPTIONS: MultiOption[] = (['high', 'medium', 'low', 'unclassified'] as const).map((r) => ({ value: r, label: RATING_LABEL[r] }))
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const CLEARED: Partial<PursuitFilters> = { q: '', territory: [], region: [], account: [], stage: [], winnability: [], profitability: [], tier: [], discipline: [], year: undefined, month: undefined }

type ListKey = 'territory' | 'region' | 'account' | 'stage' | 'winnability' | 'profitability' | 'tier' | 'discipline'
const KIND: Record<ListKey, string> = { territory: 'Territory', region: 'Region', account: 'Customer', stage: 'Stage', winnability: 'Winnability', profitability: 'Profitability', tier: 'Amount', discipline: 'Discipline' }

/**
 * The filters shared by the board and the table. Search, Stage and Territory are always in view.
 * The rest sit behind Filters, and everything that is applied shows below as a chip that removes
 * itself, so nothing narrows the list out of sight. Region choices follow the chosen territories,
 * and choosing a territory drops any region outside it. Unassigned is its own choice.
 */
export function FilterBar({
  filters,
  onChange,
  regions,
  accounts,
  accountsTotal,
  stages,
  thisYear,
}: {
  filters: PursuitFilters
  onChange: (patch: Partial<PursuitFilters>) => void
  regions: TerritoryRegions | null
  accounts: { id: string; name: string }[]
  /** How many customers there are in all, when the list above is only the first part. */
  accountsTotal: number
  stages: StageTotal[]
  thisYear: number
}) {
  const [more, setMore] = useState(false)
  const territoryOptions: MultiOption[] = [
    ...(regions?.territories.map((t) => ({ value: t.id, label: `${t.id} ${t.name}` })) ?? ['TL1', 'TL2', 'TL3'].map((id) => ({ value: id, label: id }))),
    { value: 'unassigned', label: 'Unassigned' },
  ]
  const allowed = new Set(filters.territory.length ? filters.territory : (regions?.territories.map((t) => t.id) ?? []))
  const regionOptions: MultiOption[] = [
    ...(regions?.territories.filter((t) => allowed.has(t.id) || filters.territory.length === 0).flatMap((t) => t.regions.map((r) => ({ value: r.id, label: `${r.code} ${r.name}` }))) ?? []),
    { value: 'unassigned', label: 'Unassigned' },
  ]
  const baseYears = Array.from({ length: 6 }, (_, i) => thisYear - 3 + i)
  // A year from a link that is outside the usual range is still listed, so the control says what is applied.
  const years = filters.year !== undefined && !baseYears.includes(filters.year) ? [...baseYears, filters.year].sort((a, b) => a - b) : baseYears
  const active = activeFilterCount(filters)
  // The filters behind the button, so the button can say how many are in force.
  const hidden = (['region', 'account', 'winnability', 'profitability', 'tier', 'discipline'] as const).filter((k) => filters[k].length).length + (filters.year !== undefined ? 1 : 0)

  const setTerritory = (territory: string[]) => {
    // A region outside the chosen territories would match nothing, so it is dropped.
    const inside = new Set(regions?.territories.filter((t) => territory.length === 0 || territory.includes(t.id)).flatMap((t) => t.regions.map((r) => r.id)))
    onChange({ territory, region: filters.region.filter((r) => r === 'unassigned' || inside.has(r)) })
  }

  // Every applied value, named the way its control names it. A value the lists do not know yet (a link, a long customer list) still shows.
  const allRegions = new Map(regions?.territories.flatMap((t) => t.regions.map((r) => [r.id, `${r.code} ${r.name}`] as const)))
  const rating = (v: string) => RATING_LABEL[v as keyof typeof RATING_LABEL] ?? v
  const nameOf: Record<ListKey, (v: string) => string> = {
    territory: (v) => territoryOptions.find((o) => o.value === v)?.label ?? v,
    region: (v) => (v === 'unassigned' ? 'Unassigned' : (allRegions.get(v) ?? 'A region')),
    account: (v) => accounts.find((a) => a.id === v)?.name ?? 'A customer',
    stage: (v) => stages.find((s) => s.stageId === v)?.name ?? 'A stage',
    winnability: rating,
    profitability: rating,
    tier: rating,
    discipline: (v) => DISCIPLINE_LABEL[v] ?? v,
  }
  const chips: { key: string; kind: string; value: string; remove: () => void }[] = [
    ...(Object.keys(KIND) as ListKey[]).flatMap((k) =>
      filters[k].map((v) => ({
        key: `${k}:${v}`,
        kind: KIND[k],
        value: nameOf[k](v),
        remove: () => (k === 'territory' ? setTerritory(filters.territory.filter((x) => x !== v)) : onChange({ [k]: filters[k].filter((x) => x !== v) })),
      })),
    ),
    ...(filters.year !== undefined ? [{ key: 'year', kind: 'Year', value: String(filters.year), remove: () => onChange({ year: undefined, month: undefined }) }] : []),
    ...(filters.year !== undefined && filters.month !== undefined ? [{ key: 'month', kind: 'Month', value: MONTHS[filters.month - 1]!, remove: () => onChange({ month: undefined }) }] : []),
  ]

  return (
    <section aria-label="Filters" className="panel mb-5 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-[14rem] flex-1 basis-64">
          <span className="sr-only">Search pursuits</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input type="search" value={filters.q} onChange={(e) => onChange({ q: e.target.value })} placeholder="Search pursuit or customer" className="w-full pl-9" />
        </label>
        <MultiSelect className="w-full sm:w-56" label="Stage" options={stages.map((s) => ({ value: s.stageId, label: s.name }))} value={filters.stage} onChange={(stage) => onChange({ stage })} />
        <MultiSelect className="w-full sm:w-56" label="Territory" options={territoryOptions} value={filters.territory} onChange={setTerritory} />
        <Button aria-expanded={more} aria-controls="more-filters" onClick={() => setMore((m) => !m)}>
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          Filters
          {hidden ? (
            <span className="num rounded-full bg-accent-fill px-1.5 text-[11px] leading-5 text-on-accent" aria-label={`${hidden} applied`}>
              {hidden}
            </span>
          ) : null}
        </Button>
      </div>

      {more ? (
        <div id="more-filters" className="mt-4 border-t border-line/60 pt-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <MultiSelect label="Region" options={regionOptions} value={filters.region} onChange={(region) => onChange({ region })} />
            <div>
              <MultiSelect label="Customer" options={accounts.map((a) => ({ value: a.id, label: a.name }))} value={filters.account} onChange={(account) => onChange({ account })} />
              {accountsTotal > accounts.length ? (
                <p className="mt-1 text-xs text-faint">
                  First {accounts.length} of {accountsTotal} customers. Search by name to find others.
                </p>
              ) : null}
            </div>
            <MultiSelect label="Winnability" options={RATING_OPTIONS} value={filters.winnability} onChange={(winnability) => onChange({ winnability })} />
            <MultiSelect label="Product profitability" options={RATING_OPTIONS} value={filters.profitability} onChange={(profitability) => onChange({ profitability })} />
            <MultiSelect label="Pursuit amount" options={RATING_OPTIONS} value={filters.tier} onChange={(tier) => onChange({ tier })} />
            <MultiSelect
              label="Discipline"
              options={[...DISCIPLINES, 'unclassified'].map((d) => ({ value: d, label: DISCIPLINE_LABEL[d]! }))}
              value={filters.discipline}
              onChange={(discipline) => onChange({ discipline })}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3" role="group" aria-label="Date">
            <Select aria-label="Date basis" value={filters.basis} onChange={(e) => onChange({ basis: e.target.value as DateBasis })} className="w-auto">
              {(Object.keys(BASIS_LABEL) as DateBasis[]).map((b) => (
                <option key={b} value={b}>
                  By {BASIS_LABEL[b].toLowerCase()}
                </option>
              ))}
            </Select>
            <Select aria-label="Year" value={filters.year ?? ''} onChange={(e) => onChange({ year: e.target.value ? Number(e.target.value) : undefined, month: e.target.value ? filters.month : undefined })} className="w-auto">
              <option value="">Any year</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
            <Select aria-label="Month" value={filters.month ?? ''} disabled={filters.year === undefined} onChange={(e) => onChange({ month: e.target.value ? Number(e.target.value) : undefined })} className="w-auto">
              <option value="">Any month</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
            <p className="text-[13px] text-faint" data-testid="date-basis-note">
              {filters.year === undefined
                ? `Dates shown are the ${BASIS_LABEL[filters.basis].toLowerCase()}. Pick a year to filter by it.`
                : `Showing pursuits whose ${BASIS_LABEL[filters.basis].toLowerCase()} is in ${filters.month ? `${MONTHS[filters.month - 1]} ` : ''}${filters.year}.${filters.basis === 'customer_po' ? ' A pursuit with several customer POs matches if any falls in the period; the date shown is its latest.' : ''}`}
            </p>
          </div>
        </div>
      ) : null}

      {chips.length || active ? (
        <ul aria-label="Applied filters" className="m-0 mt-4 flex list-none flex-wrap items-center gap-2 p-0">
          {chips.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={c.remove}
                aria-label={`Remove filter ${c.kind}: ${c.value}`}
                className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-fill/60 py-1 pr-2 pl-3 text-[13px] text-ink transition-colors duration-[var(--dur-hover)] hover:border-line-strong hover:bg-fill"
              >
                <span className="text-faint">{c.kind}:</span>
                {c.value}
                <X className="size-3.5 text-muted" aria-hidden="true" />
              </button>
            </li>
          ))}
          {active ? (
            <li>
              <Button variant="subtle" size="sm" onClick={() => onChange(CLEARED)}>
                Clear all
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  )
}

/**
 * How the results are ordered and laid out, next to the results themselves. Group and the extra
 * columns only mean something in the table.
 */
export function ResultsToolbar({
  filters,
  onChange,
  view,
  wide,
  onWide,
  children,
}: {
  filters: PursuitFilters
  onChange: (patch: Partial<PursuitFilters>) => void
  view: 'board' | 'table'
  wide: boolean
  onWide: (wide: boolean) => void
  /** The count and what it covers, on the left. */
  children: ReactNode
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 text-[13px] text-muted">{children}</div>
      <div className="flex flex-wrap items-center gap-2">
        {view === 'table' ? (
          <Select aria-label="Group by" value={filters.group} onChange={(e) => onChange({ group: e.target.value as GroupKey })} className="w-auto">
            {(Object.keys(GROUP_LABEL) as GroupKey[]).map((g) => (
              <option key={g} value={g}>
                Group: {GROUP_LABEL[g]}
              </option>
            ))}
          </Select>
        ) : null}
        <Select aria-label="Sort by" value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as SortKey })} className="w-auto">
          {(Object.keys(SORT_LABEL) as SortKey[]).map((s) => (
            <option key={s} value={s}>
              Sort: {SORT_LABEL[s]}
            </option>
          ))}
        </Select>
        {view === 'table' ? (
          <Button aria-pressed={wide} onClick={() => onWide(!wide)}>
            {wide ? 'Fewer columns' : 'More columns'}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
