import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Field'
import { MultiSelect, type MultiOption } from '@/components/ui/MultiSelect'
import { DISCIPLINES, type DateBasis, type StageTotal, type TerritoryRegions } from '@/features/pursuits/api'
import { activeFilterCount, BASIS_LABEL, DISCIPLINE_LABEL, GROUP_LABEL, RATING_LABEL, SORT_LABEL, type GroupKey, type PursuitFilters, type SortKey } from '@/features/pursuits/filters'

const RATING_OPTIONS: MultiOption[] = (['high', 'medium', 'low', 'unclassified'] as const).map((r) => ({ value: r, label: RATING_LABEL[r] }))
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * Every filter in one place, shared by the board and the table. Region choices follow the chosen
 * territories, and choosing a territory drops any region outside it. Unassigned is its own choice.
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

  const setTerritory = (territory: string[]) => {
    // A region outside the chosen territories would match nothing, so it is dropped.
    const inside = new Set(regions?.territories.filter((t) => territory.length === 0 || territory.includes(t.id)).flatMap((t) => t.regions.map((r) => r.id)))
    onChange({ territory, region: filters.region.filter((r) => r === 'unassigned' || inside.has(r)) })
  }

  return (
    <section aria-label="Filters" className="panel mb-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[14rem] flex-1">
          <span className="sr-only">Search pursuits</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input type="search" value={filters.q} onChange={(e) => onChange({ q: e.target.value })} placeholder="Search pursuit or customer" className="h-8 w-full pl-9" />
        </label>
        <Select aria-label="Group by" value={filters.group} onChange={(e) => onChange({ group: e.target.value as GroupKey })} className="h-8 w-auto text-[13px]">
          {(Object.keys(GROUP_LABEL) as GroupKey[]).map((g) => (
            <option key={g} value={g}>
              Group: {GROUP_LABEL[g]}
            </option>
          ))}
        </Select>
        <Select aria-label="Sort by" value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as SortKey })} className="h-8 w-auto text-[13px]">
          {(Object.keys(SORT_LABEL) as SortKey[]).map((s) => (
            <option key={s} value={s}>
              Sort: {SORT_LABEL[s]}
            </option>
          ))}
        </Select>
        {active ? (
          <Button size="sm" onClick={() => onChange({ q: '', territory: [], region: [], account: [], stage: [], winnability: [], profitability: [], tier: [], discipline: [], year: undefined, month: undefined })}>
            <X className="size-3.5" aria-hidden="true" />
            Clear {active} {active === 1 ? 'filter' : 'filters'}
          </Button>
        ) : null}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <MultiSelect label="Territory" options={territoryOptions} value={filters.territory} onChange={setTerritory} />
        <MultiSelect label="Region" options={regionOptions} value={filters.region} onChange={(region) => onChange({ region })} />
        <div>
          <MultiSelect label="Customer" options={accounts.map((a) => ({ value: a.id, label: a.name }))} value={filters.account} onChange={(account) => onChange({ account })} />
          {accountsTotal > accounts.length ? <p className="mt-1 text-[11px] text-faint">First {accounts.length} of {accountsTotal} customers. Search by name to find others.</p> : null}
        </div>
        <MultiSelect label="Stage" options={stages.map((s) => ({ value: s.stageId, label: s.name }))} value={filters.stage} onChange={(stage) => onChange({ stage })} />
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

      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Date">
        <Select aria-label="Date basis" value={filters.basis} onChange={(e) => onChange({ basis: e.target.value as DateBasis })} className="h-8 w-auto text-[13px]">
          {(Object.keys(BASIS_LABEL) as DateBasis[]).map((b) => (
            <option key={b} value={b}>
              By {BASIS_LABEL[b].toLowerCase()}
            </option>
          ))}
        </Select>
        <Select aria-label="Year" value={filters.year ?? ''} onChange={(e) => onChange({ year: e.target.value ? Number(e.target.value) : undefined, month: e.target.value ? filters.month : undefined })} className="h-8 w-auto text-[13px]">
          <option value="">Any year</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
        <Select aria-label="Month" value={filters.month ?? ''} disabled={filters.year === undefined} onChange={(e) => onChange({ month: e.target.value ? Number(e.target.value) : undefined })} className="h-8 w-auto text-[13px]">
          <option value="">Any month</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </Select>
        <p className="text-xs text-faint" data-testid="date-basis-note">
          {filters.year === undefined
            ? `Dates shown are the ${BASIS_LABEL[filters.basis].toLowerCase()}. Pick a year to filter by it.`
            : `Showing pursuits whose ${BASIS_LABEL[filters.basis].toLowerCase()} is in ${filters.month ? `${MONTHS[filters.month - 1]} ` : ''}${filters.year}.${filters.basis === 'customer_po' ? ' A pursuit with several customer POs matches if any falls in the period; the date shown is its latest.' : ''}`}
        </p>
      </div>
    </section>
  )
}
