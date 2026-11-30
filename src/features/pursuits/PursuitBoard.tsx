import { formatPeso } from '@shared/money'
import { useState } from 'react'
import { Select } from '@/components/ui/Field'
import type { PursuitRow, StageTotal } from '@/features/pursuits/api'
import { Estimate, RatingPill } from '@/features/pursuits/parts'
import { dateText, disciplineLabel, territoryText } from '@/features/pursuits/text'
import { cn } from '@/lib/cn'

/**
 * One column per stage, over the same rows as the table. A column states how many pursuits it
 * holds and the sum of their estimates, and says when some have no estimate, so a total never
 * quietly leaves one out. Cards open the pursuit; "Move to" changes the stage, and the database
 * records the move in the pursuit's thread.
 */
export function PursuitBoard({
  rows,
  stages,
  onOpen,
  onMove,
  moving,
  dateLabel,
  stageFilter,
}: {
  rows: PursuitRow[]
  stages: StageTotal[]
  onOpen: (row: PursuitRow) => void
  onMove: (row: PursuitRow, stageId: string) => void
  /** Pursuits whose move has not finished: they cannot be moved again yet. */
  moving: ReadonlySet<string>
  dateLabel: string
  /** Stages chosen in the Stage filter. A column outside it keeps its place but shows no figures, since it lists no cards. */
  stageFilter: string[]
}) {
  const shown = stages.filter((s) => s.kind !== 'lost' || s.pursuits > 0)
  // Drag and drop is a convenience: the Move to control on each card does the same thing by keyboard or touch,
  // through the same server check. Nothing moves on screen until the server accepts, so a refusal leaves the card where it was.
  const [over, setOver] = useState<string | null>(null)
  const drop = (e: React.DragEvent, stageId: string) => {
    e.preventDefault()
    setOver(null)
    const row = rows.find((r) => r.id === e.dataTransfer.getData('text/plain'))
    const target = stages.find((s) => s.stageId === stageId)
    const filteredOut = stageFilter.length > 0 && !stageFilter.includes(stageId)
    if (row && row.canEdit && target && !filteredOut && !moving.has(row.id) && row.stage.id !== stageId) onMove(row, stageId)
  }
  return (
    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
      {shown.map((s) => {
        const cards = rows.filter((r) => r.stage.id === s.stageId)
        const missing = s.pursuits - s.withAmount
        const outside = stageFilter.length > 0 && !stageFilter.includes(s.stageId)
        return (
          <section key={s.stageId} aria-label={`${s.name} stage`} onDragOver={(e) => { if (!outside) { e.preventDefault(); setOver(s.stageId) } }} onDragLeave={() => setOver((cur) => (cur === s.stageId ? null : cur))} onDrop={(e) => drop(e, s.stageId)} className={cn('flex w-[290px] shrink-0 flex-col gap-3 rounded-xl border border-t-2 border-line border-t-accent/70 bg-surface/60 p-3', outside && 'opacity-60', over === s.stageId && 'border-accent bg-accent/5')}>
            <header className="px-1">
              <h2 className="flex items-center justify-between gap-2 text-[14px] font-medium tracking-[-0.01em]">
                <span className="truncate">{s.name}</span>
                <span className="num rounded-md bg-fill-strong px-1.5 py-0.5 text-[11px] text-muted" aria-label={`${s.pursuits} ${s.pursuits === 1 ? 'pursuit' : 'pursuits'}`}>
                  {s.pursuits}
                </span>
              </h2>
              {outside ? (
                <p className="mt-1.5 text-xs text-faint">Outside the stage filter: its cards are hidden.</p>
              ) : (
                <>
                  <p className="num mt-1.5 text-[13px]">
                    {s.withAmount ? formatPeso(s.totalMinor) : <span className="text-faint">No estimates</span>}
                    <span className="ml-1.5 text-xs text-faint">estimated</span>
                  </p>
                  {missing > 0 && s.withAmount > 0 ? <p className="text-xs text-faint">{missing} with no estimate, not summed</p> : null}
                </>
              )}
            </header>
            <ul className="m-0 flex min-h-16 list-none flex-col gap-2 p-0">
              {cards.map((r) => (
                <li key={r.id} draggable={r.canEdit && !moving.has(r.id)} onDragStart={(e) => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move' }} className={cn('rounded-[10px] border border-line bg-raised p-3 transition-[border-color] duration-[var(--dur-hover)] hover:border-line-strong', r.canEdit && 'cursor-grab active:cursor-grabbing')}>
                  <button type="button" onClick={() => onOpen(r)} className="block w-full cursor-pointer text-left">
                    <span className="block truncate text-[13.5px] font-medium text-accent hover:underline">{r.name}</span>
                    <span className="block truncate text-xs text-muted">{r.account.name}</span>
                  </button>
                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <Estimate minor={r.amountMinor} className="text-[14px] font-medium" />
                    <RatingPill value={r.winnability} label="Win" />
                  </div>
                  <p className="mt-1.5 truncate text-xs text-faint">
                    {territoryText(r.territory, r.region)} · {r.owner.name}
                  </p>
                  {r.disciplines.length ? <p className="mt-1 truncate text-xs text-faint">{r.disciplines.map(disciplineLabel).join(', ')}</p> : null}
                  <p className="num mt-1 flex justify-between gap-2 text-xs text-faint">
                    <span>
                      {dateLabel} {dateText(r.dateOn)}
                    </span>
                    <span>{r.nextFollowUpOn ? `Follow-up ${r.nextFollowUpOn}` : 'No follow-up'}</span>
                  </p>
                  {r.canEdit ? (
                    <label className="mt-2 flex items-center gap-2 text-xs text-muted">
                      Move to
                      <Select
                        aria-label={`Move ${r.name} to stage`}
                        disabled={moving.has(r.id)}
                        value={r.stage.id}
                        onChange={(e) => onMove(r, e.target.value)}
                        className={cn('h-7 flex-1 text-xs')}
                      >
                        {stages.map((st) => (
                          <option key={st.stageId} value={st.stageId}>
                            {st.name}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
