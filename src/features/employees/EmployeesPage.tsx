import { Archive, Plus, RotateCcw, Search } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { ApiError } from '@/lib/api'
import { navigate, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useCaps } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { useUiStore } from '@/store/useUiStore'
import { employeesApi, type Department, type Employee } from './api'
import { EmployeeDialog } from './EmployeeDialog'

const SCOPE = { self: 'Your own record', tree: 'You and everyone in your reporting tree', all: 'Everyone in the company' } as const

function People({ initialId }: { initialId?: string }) {
  const caps = useCaps()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'active' | 'inactive'>('active')
  const list = useLoad(() => employeesApi.list({ q, status }), `employees:${q}:${status}`)
  const [open, setOpen] = useState<Employee | 'new' | null>(null)
  const direct = useLoad(() => (initialId ? employeesApi.get(initialId) : Promise.resolve(null)), `employee:${initialId ?? ''}`)
  const [dismissedDirect, setDismissedDirect] = useState(false)
  const showToast = useUiStore((s) => s.showToast)

  const shown = open ?? (!dismissedDirect && direct.state === 'ready' && direct.data ? direct.data.employee : null)

  return (
    <>
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
            <Input aria-label="Filter employees" placeholder="Filter by name, email or job title" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <SegmentedTabs
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' },
            ]}
          />
          {caps?.employeesWrite ? (
            <Button variant="primary" onClick={() => setOpen('new')}>
              <Plus className="size-4" aria-hidden="true" />
              Add employee
            </Button>
          ) : null}
        </div>
        {direct.state === 'error' && !dismissedDirect ? <ErrorState message={direct.error} /> : null}
        {list.state === 'loading' ? <Loading label="Loading employees" /> : null}
        {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
        {list.state === 'ready' ? (
          list.data.employees.length === 0 ? (
            <EmptyState title={q ? 'No employees match' : status === 'inactive' ? 'No inactive employees' : 'No employees yet'} />
          ) : (
            <>
              <p className="mb-2 text-xs text-muted num">
                Showing {list.data.employees.length} of {list.data.total} {status} employees
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-[13.5px]">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="py-2 pr-3 font-medium">Name</th>
                      <th className="py-2 pr-3 font-medium">Department</th>
                      <th className="py-2 pr-3 font-medium">Manager</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.employees.map((e) => (
                      <tr key={e.id} className="border-b border-line last:border-0">
                        <td className="py-2.5 pr-3">
                          <button type="button" className="cursor-pointer text-left font-medium text-accent hover:underline" onClick={() => setOpen(e)}>
                            {e.fullName}
                          </button>
                          <span className="block text-xs text-muted">{[e.jobTitle, e.workEmail].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td className="py-2.5 pr-3">{e.department?.name ?? <span className="text-faint">None</span>}</td>
                        <td className="py-2.5 pr-3">{e.manager?.fullName ?? <span className="text-faint">None</span>}</td>
                        <td className="py-2.5">
                          <span className="flex flex-wrap gap-1">
                            <Pill tone={e.status === 'active' ? 'good' : 'neutral'}>{e.status === 'active' ? 'Active' : 'Inactive'}</Pill>
                            {e.status === 'inactive' && e.user?.isActive ? <Pill tone="warn">Login still on</Pill> : null}
                            {e.isSample ? <SampleBadge /> : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : null}
      </Card>
      {shown ? (
        <EmployeeDialog
          employee={shown === 'new' ? undefined : shown}
          onClose={() => {
            setOpen(null)
            setDismissedDirect(true)
            if (initialId) navigate({ page: 'employees' })
          }}
          onSaved={(e) => {
            setOpen(null)
            setDismissedDirect(true)
            showToast({ message: `Saved ${e.fullName}.` })
            list.reload()
          }}
        />
      ) : null}
    </>
  )
}

function Departments() {
  const list = useLoad(() => employeesApi.departments(true), 'departments')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const track = useSaveStore((s) => s.track)
  const showToast = useUiStore((s) => s.showToast)

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      await track('department:new', 'New department', () => employeesApi.createDepartment(name))
      setName('')
      list.reload()
    } catch (err) {
      setError(err instanceof ApiError ? (err.fields.name ?? err.message) : 'Could not save.')
    }
  }

  const toggle = async (d: Department) => {
    try {
      await track(`department:${d.id}`, d.name, () => (d.archivedAt ? employeesApi.restoreDepartment(d.id, d.version) : employeesApi.archiveDepartment(d.id, d.version)))
      list.reload()
    } catch (err) {
      showToast({ message: `Nothing changed: ${err instanceof ApiError ? err.message : 'unknown error'}` })
      list.reload()
    }
  }

  return (
    <Card>
      <form onSubmit={add} className="mb-4 flex flex-wrap items-start gap-2">
        <div className="min-w-56 flex-1">
          <Input aria-label="New department name" placeholder="New department name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={error ? true : undefined} />
          {error ? <p className="mt-1 text-xs text-bad">{error}</p> : null}
        </div>
        <Button type="submit" variant="primary" disabled={!name.trim()}>
          <Plus className="size-4" aria-hidden="true" />
          Add department
        </Button>
      </form>
      {list.state === 'loading' ? <Loading /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.departments.length === 0 ? (
          <EmptyState title="No departments yet" />
        ) : (
          <ul className="m-0 grid list-none gap-px p-0">
            {list.data.departments.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl px-2 py-2 hover:bg-fill">
                <span className="flex-1 font-medium">{d.name}</span>
                <span className="text-xs text-muted num">{d.activeEmployees === 1 ? '1 active employee' : `${d.activeEmployees} active employees`}</span>
                {d.archivedAt ? <Pill tone="neutral">Archived</Pill> : null}
                {d.isSample ? <SampleBadge /> : null}
                <Button size="sm" variant="subtle" onClick={() => void toggle(d)}>
                  {d.archivedAt ? <RotateCcw className="size-3.5" aria-hidden="true" /> : <Archive className="size-3.5" aria-hidden="true" />}
                  {d.archivedAt ? 'Restore' : 'Archive'}
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Card>
  )
}

export default function EmployeesPage({ route }: { route: Route }) {
  const caps = useCaps()
  const tab = route.tab === 'departments' && caps?.employeesWrite ? 'departments' : 'people'
  return (
    <>
      <PageHeader title="Employees" subtitle={caps ? SCOPE[caps.employeesRead] : undefined} />
      {caps?.employeesWrite ? (
        <div className="mb-5">
          <SegmentedTabs
            label="Employee sections"
            value={tab}
            onChange={(t) => navigate({ page: 'employees', ...(t === 'departments' ? { tab: 'departments' } : {}) })}
            options={[
              { value: 'people', label: 'People' },
              { value: 'departments', label: 'Departments' },
            ]}
          />
        </div>
      ) : null}
      {tab === 'people' ? <People initialId={route.id} /> : <Departments />}
    </>
  )
}
