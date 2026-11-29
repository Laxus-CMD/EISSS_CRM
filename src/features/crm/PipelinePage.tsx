import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { GripVertical, Plus, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Money, Total } from '@/components/ui/Money'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { ApiError, get } from '@/lib/api'
import { cn } from '@/lib/cn'
import { routeHref } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { useUiStore } from '@/store/useUiStore'
import { crmApi, type Deal, type DealTotal, type Stage } from './api'
import { DealDialog } from './DealDialog'
import { DealPagination } from './DealPagination'
import { StagesDialog } from './StagesDialog'

interface Summary {
  stages: (DealTotal & { stageId: string })[]
  won: { deals: number; totalMinor: number; withAmount: number; since: string }
}

const KIND_TONE = { open: 'accent', won: 'good', lost: 'neutral' } as const
const KIND_EDGE = { open: 'border-t-accent/70', won: 'border-t-good/80', lost: 'border-t-line-strong' } as const
const KIND_WORD = { open: 'Open', won: 'Won', lost: 'Lost' } as const

function DealCard({ deal, stages, onOpen, onMove }: { deal: Deal; stages: Stage[]; onOpen: () => void; onMove: (stageId: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: deal.id, disabled: !deal.canEdit })
  return (
    <li
      ref={setNodeRef}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      className={cn('rounded-[10px] border border-line bg-raised p-3 transition-[border-color,background-color] duration-[var(--dur-hover)] hover:border-line-strong', isDragging && 'z-10 border-accent/60 opacity-90 shadow-pop')}
    >
      <div className="flex items-start gap-2">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 cursor-pointer text-left">
          <span className="block truncate text-[13.5px] font-medium text-accent hover:underline">{deal.name}</span>
          <span className="block truncate text-xs text-muted">{deal.account.name}</span>
        </button>
        {deal.canEdit ? (
          <button
            type="button"
            {...listeners}
            {...attributes}
            aria-label={`Drag ${deal.name}. Press space to pick it up, the arrow keys to move, and space again to drop.`}
            aria-roledescription="draggable deal"
            className="cursor-grab rounded-md px-1 text-faint hover:bg-fill active:cursor-grabbing"
          >
            <GripVertical className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <Money minor={deal.amountMinor} className="text-[15px] font-medium tracking-[-0.01em]" />
        {deal.isSample ? <SampleBadge /> : null}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="truncate">{deal.owner.name}</span>
        {deal.expectedCloseOn ? <span className="num shrink-0">Close {deal.expectedCloseOn}</span> : null}
      </div>
      {deal.canEdit ? (
        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          Move to
          <select
            className="h-7 flex-1 rounded-md border border-line bg-surface px-1 text-xs text-ink dark:bg-interactive"
            value={deal.stage.id}
            onChange={(e) => onMove(e.target.value)}
            aria-label={`Move ${deal.name} to stage`}
          >
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </li>
  )
}

function Column({ stage, deals, stages, summary, onOpen, onMove }: { stage: Stage; deals: Deal[]; stages: Stage[]; summary?: DealTotal; onOpen: (d: Deal) => void; onMove: (d: Deal, s: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id })
  return (
    <section
      ref={setNodeRef}
      aria-label={`${stage.name} stage`}
      className={cn('flex w-[288px] shrink-0 flex-col gap-3 rounded-xl border border-t-2 border-line bg-surface/60 p-3 transition-colors duration-[var(--dur-hover)]', KIND_EDGE[stage.kind], isOver && 'bg-accent/10 ring-2 ring-accent/40')}
    >
      <header className="px-1">
        <h2 className="flex items-center justify-between gap-2 text-[14px] font-medium tracking-[-0.01em]">
          <span className="truncate">{stage.name}</span>
          {summary ? <Pill tone="neutral" className="num">{summary.deals}</Pill> : null}
        </h2>
        <p className="mt-0.5 text-xs text-faint">{KIND_WORD[stage.kind]} stage</p>
        {summary ? <p className="mt-1.5 text-xs"><Total {...summary} /></p> : null}
      </header>
      <ul className="m-0 flex min-h-16 list-none flex-col gap-2 p-0">
        {deals.map((d) => (
          <DealCard key={d.id} deal={d} stages={stages} onOpen={() => onOpen(d)} onMove={(s) => onMove(d, s)} />
        ))}
      </ul>
    </section>
  )
}

/** The pipeline: one column per stage. Drag a card, use the keyboard, or pick "Move to". */
export default function PipelinePage() {
  const caps = useCaps()
  const stages = useLoad(() => crmApi.stages(), 'stages')
  const [offset, setOffset] = useState(0)
  const [stageFilter, setStageFilter] = useState('')
  const deals = useLoad(() => crmApi.deals({ stage: stageFilter || undefined, offset }), `deals:${stageFilter}:${offset}`)
  const summary = useLoad(() => get<Summary>('/deals/summary'), 'deal-summary')
  const [view, setView] = useState<'board' | 'table'>('board')
  const [open, setOpen] = useState<Deal | 'new' | null>(null)
  const [managing, setManaging] = useState(false)
  const track = useSaveStore((s) => s.track)
  const showToast = useUiStore((s) => s.showToast)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor))

  const reloadAll = () => {
    deals.reload()
    summary.reload()
    stages.reload()
  }

  const move = async (deal: Deal, stageId: string) => {
    if (stageId === deal.stage.id) return
    const to = stages.data?.stages.find((s) => s.id === stageId)
    try {
      const { deal: moved } = await track(`deal:${deal.id}`, `Move ${deal.name}`, () => crmApi.updateDeal(deal.id, deal.version, { stageId }))
      reloadAll()
      showToast({
        message: `Moved ${deal.name} to ${to?.name ?? 'another stage'}.`,
        undo: deal.stage.kind === 'open' && moved.stage.kind === 'open' ? () =>
          void track(`deal:${deal.id}`, `Undo move of ${deal.name}`, () => crmApi.updateDeal(moved.id, moved.version, { stageId: deal.stage.id })).then(reloadAll, (err: unknown) =>
            showToast({ message: `Could not undo: ${err instanceof ApiError ? err.message : 'unknown error'}` }),
          ) : undefined,
      })
    } catch (err) {
      reloadAll()
      showToast({ message: `Not moved: ${err instanceof ApiError ? err.message : 'unknown error'}` })
    }
  }

  const onDragEnd = (e: DragEndEvent) => {
    const deal = deals.data?.deals.find((d) => d.id === e.active.id)
    if (deal && e.over) void move(deal, String(e.over.id))
  }

  const ready = stages.state === 'ready' && deals.state === 'ready'
  const canAdd = caps?.accountsWrite !== 'none'

  return (
    <>
      <PageHeader
        title="Pipeline"
        subtitle={
          summary.state === 'ready' ? (
            <span>
              Won this month: <Total {...summary.data.won} />
            </span>
          ) : undefined
        }
        actions={
          <>
            <SegmentedTabs
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'board', label: 'Board' },
                { value: 'table', label: 'Table' },
              ]}
            />
            {caps?.stagesManage ? (
              <Button onClick={() => setManaging(true)}>
                <Settings2 className="size-4" aria-hidden="true" />
                Stages
              </Button>
            ) : null}
            {canAdd ? (
              <Button variant="primary" onClick={() => setOpen('new')}>
                <Plus className="size-4" aria-hidden="true" />
                Add deal
              </Button>
            ) : null}
          </>
        }
      />
      {stages.state === 'ready' ? (
        <label className="mb-2 flex items-center gap-2 text-xs text-muted">
          Filter cards by stage
          <select value={stageFilter} onChange={(e) => { setStageFilter(e.target.value); setOffset(0) }} className="rounded-md border border-line bg-surface p-1 text-ink">
            <option value="">All stages</option>
            {stages.data.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
          </select>
        </label>
      ) : null}
      {stages.state === 'error' || deals.state === 'error' || summary.state === 'error' ? <ErrorState message={stages.error ?? deals.error ?? summary.error ?? ''} onRetry={reloadAll} /> : null}
      {!ready && stages.state !== 'error' && deals.state !== 'error' ? <Loading label="Loading the pipeline" /> : null}
      {ready ? (
        deals.data.deals.length === 0 ? (
          <EmptyState title={stageFilter || offset ? 'No deals on this page' : 'No deals yet'}>{canAdd && !stageFilter && !offset ? 'Add one here, or from an account.' : null}</EmptyState>
        ) : view === 'board' ? (
          <DndContext sensors={sensors} onDragEnd={onDragEnd}>
            <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
              {stages.data.stages.map((s) => (
                <Column
                  key={s.id}
                  stage={s}
                  stages={stages.data.stages}
                  deals={deals.data.deals.filter((d) => d.stage.id === s.id)}
                  summary={summary.data?.stages.find((p) => p.stageId === s.id)}
                  onOpen={setOpen}
                  onMove={(d, to) => void move(d, to)}
                />
              ))}
            </div>
          </DndContext>
        ) : (
          <Card>
            <CardHeader title="All deals" meta={`${deals.data.total} deals`} />
            <div className="overflow-x-auto">
              <table className="dt min-w-[640px]">
                <thead>
                  <tr>
                    <th scope="col">Deal</th>
                    <th scope="col">Account</th>
                    <th scope="col">Stage</th>
                    <th scope="col" className="r">
                      Amount
                    </th>
                    <th scope="col">Expected close</th>
                  </tr>
                </thead>
                <tbody>
                  {deals.data.deals.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <button type="button" className="cursor-pointer text-left font-medium text-accent hover:underline" onClick={() => setOpen(d)}>
                          {d.name}
                        </button>
                      </td>
                      <td>
                        <a className="hover:underline" href={routeHref({ page: 'accounts', id: d.account.id })}>
                          {d.account.name}
                        </a>
                      </td>
                      <td>
                        <Pill tone={KIND_TONE[d.stage.kind]}>{d.stage.name}</Pill>
                      </td>
                      <td className="r">
                        <Money minor={d.amountMinor} />
                      </td>
                      <td className="text-muted num">{d.expectedCloseOn ?? 'Not set'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : null}
      {deals.state === 'ready' ? <DealPagination offset={offset} count={deals.data.deals.length} total={deals.data.total} onChange={setOffset} /> : null}
      {open && stages.state === 'ready' ? (
        <DealDialog
          deal={open === 'new' ? undefined : open}
          stages={stages.data.stages}
          onClose={() => setOpen(null)}
          onSaved={(d) => {
            setOpen(null)
            showToast({ message: `Saved ${d.name}.` })
            reloadAll()
          }}
        />
      ) : null}
      {managing ? (
        <StagesDialog
          onClose={() => {
            setManaging(false)
            reloadAll()
          }}
        />
      ) : null}
    </>
  )
}
