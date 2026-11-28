import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useUiStore } from '@/store/useUiStore'
import { PROJECT_PAGE_SIZE, projectsApi, type ProjectStatus } from './api'
import { ProjectDetailDialog } from './ProjectDetailDialog'
import { ProjectDialog } from './ProjectDialog'
import { PROJECT_LABELS } from './projectLabels'
import { ProjectStatusPill } from './ProjectStatusPill'

type Filter = 'all' | ProjectStatus | 'archived'
const STATUSES: ProjectStatus[] = ['active', 'on_hold', 'closed']

/** Projects: code, name, status and budget. A budget that was never set reads "No budget set", not zero. */
export function ProjectsTab({ openId }: { openId?: string }) {
  const caps = useCaps()
  const canWrite = Boolean(caps?.projectsWrite)
  const showToast = useUiStore((s) => s.showToast)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [openedId, setOpenedId] = useState<string | null>(openId ?? null)
  const search = useDebounced(q)
  const list = useLoad(
    () => projectsApi.list({ q: search, status: filter === 'all' || filter === 'archived' ? undefined : filter, archived: filter === 'archived', offset }),
    `projects:${search}:${filter}:${offset}`,
  )
  const total = list.state === 'ready' ? list.data.total : null
  if (total !== null && total > 0 && offset >= total) setOffset(Math.floor((total - 1) / PROJECT_PAGE_SIZE) * PROJECT_PAGE_SIZE)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input
            aria-label="Filter projects by code or name"
            placeholder="Filter by code or name"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setOffset(0)
            }}
            className="pl-9"
          />
        </div>
        <SegmentedTabs
          label="Show projects"
          value={filter}
          onChange={(f) => {
            setFilter(f)
            setOffset(0)
          }}
          options={[{ value: 'all', label: 'All' }, ...STATUSES.map((s) => ({ value: s, label: PROJECT_LABELS[s] })), { value: 'archived', label: 'Archived' }]}
        />
        {canWrite ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden="true" />
            New project
          </Button>
        ) : null}
      </div>
      {list.state === 'loading' ? <Loading label="Loading projects" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.projects.length === 0 ? (
          <EmptyState title={q || filter !== 'all' ? 'No projects match' : 'No projects yet'}>{canWrite && !q && filter === 'all' ? 'Start one with New project.' : null}</EmptyState>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {offset + 1} to {offset + list.data.projects.length} of {list.data.total} projects
            </p>
            <div className="overflow-x-auto">
              <table className="dt min-w-[760px]">
                <thead>
                  <tr>
                    <th scope="col">Code</th>
                    <th scope="col">Name</th>
                    <th scope="col">Account</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="r">
                      Budget
                    </th>
                    <th scope="col" className="r">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.projects.map((p) => (
                    <tr key={p.id}>
                      <td className="num font-medium">{p.code}</td>
                      <td className="max-w-[18rem] truncate">{p.name}</td>
                      <td className="max-w-[14rem] truncate">{p.account ? (p.account.name ?? 'Account') : <span className="text-faint">None</span>}</td>
                      <td>
                        <span className="inline-flex gap-1">
                          <ProjectStatusPill status={p.status} />
                          {p.archivedAt ? <Pill tone="neutral">Archived</Pill> : null}
                          {p.isSample ? <SampleBadge /> : null}
                        </span>
                      </td>
                      <td className="r">{p.budgetMinor === null ? <span className="text-faint">No budget set</span> : <Money minor={p.budgetMinor} />}</td>
                      <td className="r">
                        <Button size="sm" aria-label={`Open project ${p.code}`} onClick={() => setOpenedId(p.id)}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data.total > PROJECT_PAGE_SIZE ? (
              <div className="mt-3 flex justify-between">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - PROJECT_PAGE_SIZE))}>
                  Previous
                </Button>
                <Button size="sm" disabled={offset + PROJECT_PAGE_SIZE >= list.data.total} onClick={() => setOffset((o) => o + PROJECT_PAGE_SIZE)}>
                  Next
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
      {creating ? (
        <ProjectDialog
          onClose={() => setCreating(false)}
          onSaved={(p) => {
            setCreating(false)
            showToast({ message: `Added project ${p.code}.` })
            list.reload()
            setOpenedId(p.id)
          }}
        />
      ) : null}
      {openedId ? (
        <ProjectDetailDialog
          id={openedId}
          onClose={() => setOpenedId(null)}
          onChanged={(message) => {
            if (message) showToast({ message })
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}
