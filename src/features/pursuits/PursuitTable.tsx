import { Fragment } from 'react'
import { Pill } from '@/components/ui/Chip'
import type { PursuitRow } from '@/features/pursuits/api'
import type { GroupKey } from '@/features/pursuits/filters'
import { Estimate, RatingPill } from '@/features/pursuits/parts'
import { dateText, disciplineLabel } from '@/features/pursuits/text'

interface Header {
  key: string
  label: string
  level: number
}

/** The group a row belongs to at each level, so a header is written once where a group begins. */
function levels(r: PursuitRow, group: GroupKey): { key: string; label: string }[] {
  const territory = { key: `t:${r.territory?.id ?? 'none'}`, label: r.territory ? `${r.territory.id} ${r.territory.name}` : 'Unassigned territory' }
  const region = { key: `r:${r.region?.id ?? 'none'}`, label: r.region ? `Region ${r.region.code} · ${r.region.name}` : 'No region' }
  const customer = { key: `c:${r.account.id}`, label: r.account.name }
  switch (group) {
    case 'territory_region_customer':
      return [territory, { ...region, key: `${territory.key}/${region.key}` }, { ...customer, key: `${territory.key}/${region.key}/${customer.key}` }]
    case 'territory':
      return [territory]
    case 'region':
      return [region]
    case 'customer':
      return [customer]
    case 'stage':
      return [{ key: `s:${r.stage.id}`, label: r.stage.name }]
    case 'none':
      return []
  }
}

/**
 * The searchable list over the same rows as the board. When grouped, a heading row opens each
 * group with how many pursuits it holds. The order comes from the server, which sorts by group
 * first, so groups are contiguous.
 */
/** Each row with the headings that open a group at it, written once where a group begins. */
function withHeaders(rows: PursuitRow[], group: GroupKey): { row: PursuitRow; headers: Header[] }[] {
  const out: { row: PursuitRow; headers: Header[] }[] = []
  let previous: string[] = []
  for (const row of rows) {
    const here = levels(row, group)
    const headers: Header[] = []
    here.forEach((l, i) => {
      if (previous[i] !== l.key) {
        headers.push({ key: l.key, label: l.label, level: i })
        previous = previous.slice(0, i)
      }
    })
    previous = here.map((l) => l.key)
    out.push({ row, headers })
  }
  return out
}

/**
 * Six columns by default: what the pursuit is, who for, where it stands, how much, what happens
 * next and who owns it. The rest (territory, winnability, disciplines and the date the filters use)
 * are in the pursuit's details, and `wide` adds them here for people who want to scan them.
 * `complete` is false when the rows are one page of many: a group count would then count only this page, so it is left out.
 */
export function PursuitTable({ rows, group, onOpen, dateLabel, wide, complete }: { rows: PursuitRow[]; group: GroupKey; onOpen: (row: PursuitRow) => void; dateLabel: string; wide: boolean; complete: boolean }) {
  const counts = new Map<string, number>()
  for (const r of rows) for (const l of levels(r, group)) counts.set(l.key, (counts.get(l.key) ?? 0) + 1)
  return (
    <div className="panel overflow-x-auto p-4 sm:p-5">
      <table className={wide ? 'dt min-w-[1040px]' : 'dt min-w-[720px]'}>
        <caption className="sr-only">Sales pursuits{group === 'none' ? '' : ', grouped'}</caption>
        <thead>
          <tr>
            <th scope="col">Pursuit</th>
            <th scope="col">Customer</th>
            {wide ? <th scope="col">Territory · region</th> : null}
            <th scope="col">Stage</th>
            <th scope="col" className="r">
              Estimate
            </th>
            <th scope="col">Next follow-up</th>
            {wide ? <th scope="col">Winnability</th> : null}
            {wide ? <th scope="col">Disciplines</th> : null}
            {wide ? <th scope="col">{dateLabel}</th> : null}
            <th scope="col">Owner</th>
          </tr>
        </thead>
        <tbody>
          {withHeaders(rows, group).map(({ row: r, headers }) => {
            return (
              <Fragment key={r.id}>
                {headers.map((h) => (
                  <tr key={h.key} className="bg-fill/40">
                    <th scope="rowgroup" colSpan={wide ? 10 : 6} className="!py-2 text-left !text-[13px] !font-medium !text-ink" style={{ paddingLeft: `${h.level * 16}px` }}>
                      {h.label}
                      {complete ? <span className="num ml-1 font-normal text-faint">{counts.get(h.key)}</span> : null}
                    </th>
                  </tr>
                ))}
                <tr>
                  <td className="max-w-[16rem] truncate">
                    <button type="button" onClick={() => onOpen(r)} className="cursor-pointer text-left font-medium text-accent hover:underline">
                      {r.name}
                    </button>
                  </td>
                  <td className="max-w-[12rem] truncate">{r.account.name}</td>
                  {wide ? <td className="whitespace-nowrap text-muted">{r.territory ? `${r.territory.id} · ${r.region?.code ?? '—'}` : 'Unassigned'}</td> : null}
                  <td>
                    <Pill tone={r.stage.kind === 'won' ? 'good' : r.stage.kind === 'lost' ? 'neutral' : 'accent'}>{r.stage.name}</Pill>
                  </td>
                  <td className="r">
                    <Estimate minor={r.amountMinor} />
                  </td>
                  <td className="num whitespace-nowrap">{dateText(r.nextFollowUpOn)}</td>
                  {wide ? (
                    <td>
                      <RatingPill value={r.winnability} />
                    </td>
                  ) : null}
                  {wide ? <td className="max-w-[12rem] truncate text-muted">{r.disciplines.length ? r.disciplines.map(disciplineLabel).join(', ') : '—'}</td> : null}
                  {wide ? <td className="num whitespace-nowrap text-muted">{dateText(r.dateOn)}</td> : null}
                  <td className="whitespace-nowrap text-muted">{r.owner.name}</td>
                </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
