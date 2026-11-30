import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { DealDialog } from '@/features/crm/DealDialog'
import { crmApi } from '@/features/crm/api'
import { pursuitsApi, type PursuitList, type PursuitRow } from '@/features/pursuits/api'
import { FilterBar } from '@/features/pursuits/FilterBar'
import { activeFilterCount, BASIS_LABEL, filtersFromQuery, filtersToQuery, type PursuitFilters, type ViewKind } from '@/features/pursuits/filters'
import { PursuitBoard } from '@/features/pursuits/PursuitBoard'
import { PursuitDetail } from '@/features/pursuits/PursuitDetail'
import { PursuitTable } from '@/features/pursuits/PursuitTable'
import { ApiError, get } from '@/lib/api'
import { navigate, type Route } from '@/lib/route'
import { useCaps } from '@/store/useAuthStore'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { useUiStore } from '@/store/useUiStore'

/**
 * Sales Pursuits: the deals of the company as a pipeline, from Sales Lead to PO, as a board and a
 * searchable table over the same records. The filters and the view live in the URL, so a
 * territory dashboard can link to a filtered tracker and a refresh keeps the view. A pursuit is a
 * deal: nothing is typed twice, and the same row rules apply as on every other deal screen.
 */
export default function PursuitsPage({ route }: { route: Route }) {
  const caps = useCaps()
  const urlQuery = route.query ?? ''
  const fromUrl = filtersFromQuery(urlQuery)
  const [filters, setFilters] = useState<PursuitFilters>(fromUrl.filters)
  const [view, setView] = useState<ViewKind>(fromUrl.view)
  const [seenUrl, setSeenUrl] = useState(urlQuery)
  const mine = filtersToQuery(filters, view)

  // An address that changed from outside (a link, Back) replaces what is on screen.
  if (seenUrl !== urlQuery) {
    setSeenUrl(urlQuery)
    if (filtersToQuery(fromUrl.filters, fromUrl.view) !== mine) {
      setFilters(fromUrl.filters)
      setView(fromUrl.view)
    }
  }

  // What is on screen reaches the address, once typing has paused.
  const settled = useDebounced(mine, 300)
  useEffect(() => {
    if (settled !== urlQuery) navigate({ page: 'pursuits', ...(route.id ? { id: route.id } : {}), ...(settled ? { query: settled } : {}) }, { replace: true })
    // The address is only written from the settled value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled])

  const fetchFilters = filtersFromQuery(settled).filters
  const list = useLoad(() => pursuitsApi.list(fetchFilters), `pursuits:${filtersToQuery(fetchFilters, 'board')}`)
  // What was last loaded stays on screen while the next answer is fetched, so a move or a filter does not blank the board.
  const [shown, setShown] = useState<PursuitList | null>(null)
  if (list.state === 'ready' && list.data !== shown) setShown(list.data)
  const refreshing = list.state === 'loading' && shown !== null
  const regions = useLoad(() => pursuitsApi.regions(), 'regions')
  const accounts = useLoad(() => get<{ accounts: { id: string; name: string }[]; total: number }>('/accounts?limit=200'), 'pursuit-accounts')
  const stages = useLoad(() => crmApi.stages(), 'stages')
  const [adding, setAdding] = useState(false)
  const [thisYear] = useState(() => new Date().getFullYear())
  const showToast = useUiStore((s) => s.showToast)

  const data = list.state === 'error' ? null : shown
  const dateLabel = BASIS_LABEL[data?.dateBasis ?? filters.basis]
  const canAdd = caps?.accountsWrite !== 'none'

  const [moveError, setMoveError] = useState<string | null>(null)
  // Pursuits with a move on its way. A second move would carry the old version and be refused for a reason that is not true.
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set())
  const move = async (row: PursuitRow, stageId: string) => {
    if (stageId === row.stage.id || moving.has(row.id)) return
    setMoveError(null)
    setMoving((m) => new Set(m).add(row.id))
    try {
      // Not tracked as a save: a refused move is not an unsaved edit, the card never changed.
      await pursuitsApi.moveStage(row.id, row.version, stageId)
      showToast({ message: `Moved ${row.name}. The move is in its thread.` })
    } catch (err) {
      // A refusal leaves the pursuit in its stage. Say why, and what to do, where it will be seen.
      const why = err instanceof ApiError ? (err.status === 409 ? 'Someone else changed it first. The board has been refreshed: try again.' : (err.fields.stageId ?? err.message)) : 'Something went wrong.'
      setMoveError(`${row.name} stays in ${row.stage.name}. ${why}`)
    } finally {
      setMoving((m) => {
        const n = new Set(m)
        n.delete(row.id)
        return n
      })
    }
    list.reload()
  }

  const open = (row: PursuitRow) => navigate({ page: 'pursuits', id: row.id, ...(settled ? { query: settled } : {}) })
  const closeDetail = () => navigate({ page: 'pursuits', ...(settled ? { query: settled } : {}) }, { replace: true })

  return (
    <>
      <PageHeader
        title="Sales Pursuits"
        subtitle="Every deal as a pursuit, from lead to purchase order."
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
            {canAdd ? (
              <Button variant="primary" onClick={() => setAdding(true)} disabled={stages.state !== 'ready'}>
                <Plus className="size-4" aria-hidden="true" />
                Add pursuit
              </Button>
            ) : null}
          </>
        }
      />

      <FilterBar
        filters={filters}
        onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
        regions={regions.state === 'ready' ? regions.data : null}
        accounts={accounts.state === 'ready' ? accounts.data.accounts : []}
        accountsTotal={accounts.state === 'ready' ? accounts.data.total : 0}
        stages={data?.stages ?? []}
        thisYear={thisYear}
      />

      {list.state === 'loading' && shown === null ? <Loading label="Loading pursuits" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}

      {data ? (
        data.total === 0 ? (
          <EmptyState title="No pursuits match">
            {activeFilterCount(filters) === 0 ? 'Add one here, or from a customer.' : 'Loosen a filter, or clear them all.'}
          </EmptyState>
        ) : (
          <>
            {data.total > data.pursuits.length ? (
              <p className="num mb-2 text-xs text-muted">
                Showing the first {data.pursuits.length} of {data.total}. Narrow the filters to see the rest. Stage totals count every match.{filters.stage.length ? ' They follow every filter except Stage.' : ''}
              </p>
            ) : (
              <p className="num mb-2 text-xs text-muted">
                {data.total} {data.total === 1 ? 'pursuit' : 'pursuits'}.{refreshing ? ' Updating…' : ''}{filters.stage.length ? ' Stage totals follow every filter except Stage.' : ''}
              </p>
            )}
            {moveError ? (
              <p role="alert" className="mb-3 flex items-start justify-between gap-3 rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
                <span>{moveError}</span>
                <button type="button" className="cursor-pointer underline" onClick={() => setMoveError(null)}>
                  Dismiss
                </button>
              </p>
            ) : null}
            {view === 'board' ? (
              <PursuitBoard rows={data.pursuits} stages={data.stages} onOpen={open} onMove={(r, s) => void move(r, s)} moving={moving} dateLabel={dateLabel} stageFilter={filters.stage} />
            ) : (
              <PursuitTable rows={data.pursuits} group={filters.group} onOpen={open} dateLabel={dateLabel} />
            )}
          </>
        )
      ) : null}

      {route.id ? <PursuitDetail id={route.id} stages={data?.stages ?? []} regions={regions.state === 'ready' ? regions.data : null} onClose={closeDetail} onChanged={list.reload} /> : null}
      {adding && stages.state === 'ready' ? (
        <DealDialog
          stages={stages.data.stages}
          onClose={() => setAdding(false)}
          onSaved={(d) => {
            setAdding(false)
            showToast({ message: `Added ${d.name}.` })
            list.reload()
          }}
        />
      ) : null}
    </>
  )
}
