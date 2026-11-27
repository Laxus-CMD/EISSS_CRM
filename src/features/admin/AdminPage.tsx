import { ROLE_INFO } from '@shared/access'
import { Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { ImportDialog } from '@/features/crm/ImportDialog'
import { StagesDialog } from '@/features/crm/StagesDialog'
import { Pill } from '@/components/ui/Chip'
import { Input } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SegmentedTabs } from '@/components/ui/Tabs'
import { navigate, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useUiStore } from '@/store/useUiStore'
import { adminApi, type AuditEvent, type UserRecord } from './api'
import { EditUserDialog, NewUserDialog } from './UserDialog'

function UsersTab() {
  const [q, setQ] = useState('')
  const users = useLoad(() => adminApi.users(q), `users:${q}`)
  const [editing, setEditing] = useState<UserRecord | null>(null)
  const [adding, setAdding] = useState(false)
  const showToast = useUiStore((s) => s.showToast)

  const replace = (u: UserRecord) => {
    if (users.state !== 'ready') return
    const list = users.data.users.some((x) => x.id === u.id) ? users.data.users.map((x) => (x.id === u.id ? u : x)) : [u, ...users.data.users]
    users.set({ users: list, total: users.data.total + (list.length - users.data.users.length) })
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
          <Input aria-label="Filter users by name or email" placeholder="Filter by name or email" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden="true" />
          Add user
        </Button>
      </div>
      {users.state === 'loading' ? <Loading label="Loading users" /> : null}
      {users.state === 'error' ? <ErrorState message={users.error} onRetry={users.reload} /> : null}
      {users.state === 'ready' ? (
        users.data.users.length === 0 ? (
          <EmptyState title={q ? 'No users match' : 'No users yet'} />
        ) : (
          <>
            <p className="mb-2 text-xs text-muted num">
              Showing {users.data.users.length} of {users.data.total} users
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-[13.5px]">
                <thead className="text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 font-medium">Roles</th>
                    <th className="py-2 pr-3 font-medium">Access</th>
                    <th className="py-2 font-medium">Last sign-in</th>
                  </tr>
                </thead>
                <tbody>
                  {users.data.users.map((u) => (
                    <tr key={u.id} className="border-b border-line last:border-0">
                      <td className="py-2.5 pr-3">
                        <button type="button" className="cursor-pointer text-left font-medium text-accent hover:underline" onClick={() => setEditing(u)}>
                          {u.name}
                        </button>
                        <span className="block text-xs text-muted">{u.email}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="flex flex-wrap gap-1">
                          {u.roles.length ? u.roles.map((r) => <Pill key={r} tone="neutral">{ROLE_INFO[r].label}</Pill>) : <span className="text-muted">No roles</span>}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Pill tone={u.isActive ? 'good' : 'bad'}>{u.isActive ? 'Active' : 'Access off'}</Pill>
                      </td>
                      <td className="py-2.5 text-muted num">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : null}
      {adding ? (
        <NewUserDialog
          onClose={() => setAdding(false)}
          onCreated={(u) => {
            setAdding(false)
            replace(u)
            showToast({ message: `Added ${u.name}.` })
          }}
        />
      ) : null}
      {editing ? <EditUserDialog user={editing} onClose={() => setEditing(null)} onChanged={replace} /> : null}
    </Card>
  )
}

function describeChanges(changes: Record<string, unknown>): string {
  const parts = Object.entries(changes).map(([k, v]) => {
    if (Array.isArray(v) && v.length === 2) return `${k}: ${JSON.stringify(v[0])} → ${JSON.stringify(v[1])}`
    return `${k}: ${JSON.stringify(v)}`
  })
  return parts.join('; ')
}

function AuditTab() {
  const [action, setAction] = useState('')
  const [pages, setPages] = useState<number[]>([])
  const before = pages.at(-1)
  const log = useLoad(() => adminApi.audit({ action: action || undefined, before }), `audit:${action}:${before ?? ''}`)

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          aria-label="Filter by action, like user. or auth.signed_in"
          placeholder="Filter by action, like user. or auth.signed_in"
          value={action}
          onChange={(e) => {
            setAction(e.target.value.trim().toLowerCase())
            setPages([])
          }}
          className="min-w-56 flex-1"
        />
      </div>
      {log.state === 'loading' ? <Loading label="Loading the audit log" /> : null}
      {log.state === 'error' ? <ErrorState message={log.error} onRetry={log.reload} /> : null}
      {log.state === 'ready' ? (
        log.data.events.length === 0 ? (
          <EmptyState title="No entries match" />
        ) : (
          <>
            <ol className="m-0 flex list-none flex-col p-0">
              {log.data.events.map((e: AuditEvent) => (
                <li key={e.id} className="grid gap-1 border-b border-line py-2.5 last:border-0 sm:grid-cols-[180px_1fr]">
                  <time className="text-xs text-muted num" dateTime={e.occurredAt}>
                    {new Date(e.occurredAt).toLocaleString()}
                  </time>
                  <div className="min-w-0">
                    <p className="text-[13.5px]">
                      <code className="font-mono text-[12.5px]">{e.action}</code> by {e.actorName ?? (e.actorId ? 'unknown user' : 'the system')}
                      {e.targetType ? (
                        <span className="text-muted">
                          {' '}
                          on {e.targetType} <code className="font-mono text-[11.5px]">{e.targetId?.slice(0, 8)}</code>
                        </span>
                      ) : null}
                    </p>
                    {Object.keys(e.changes ?? {}).length ? <p className="truncate text-xs text-muted" title={describeChanges(e.changes)}>{describeChanges(e.changes)}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex justify-between gap-2">
              <Button size="sm" disabled={!pages.length} onClick={() => setPages((p) => p.slice(0, -1))}>
                Newer
              </Button>
              <Button size="sm" disabled={!log.data.next} onClick={() => log.data.next && setPages((p) => [...p, log.data.next!])}>
                Older
              </Button>
            </div>
          </>
        )
      ) : null}
    </Card>
  )
}

type Tab = 'users' | 'audit' | 'import' | 'stages'
const TABS: Tab[] = ['users', 'audit', 'import', 'stages']

function ImportTab() {
  const [open, setOpen] = useState(false)
  return (
    <Card>
      <CardHeader title="Import accounts and contacts" />
      <p className="mb-4 text-[13.5px] text-muted">
        Admins import for any owner: each row names its owner in <code className="font-mono text-[12px]">owner_email</code>. You still cannot open the accounts afterwards
        unless another role lets you.
      </p>
      <Button variant="primary" onClick={() => setOpen(true)}>
        Choose a CSV file
      </Button>
      {open ? <ImportDialog onClose={() => setOpen(false)} onImported={() => {}} /> : null}
    </Card>
  )
}

function StagesTab() {
  const [open, setOpen] = useState(false)
  return (
    <Card>
      <CardHeader title="Deal stages" />
      <p className="mb-4 text-[13.5px] text-muted">Rename, reorder, add and archive the stages every pipeline uses. Won and Lost always stay.</p>
      <Button variant="primary" onClick={() => setOpen(true)}>
        Manage stages
      </Button>
      {open ? <StagesDialog onClose={() => setOpen(false)} /> : null}
    </Card>
  )
}

export default function AdminPage({ route }: { route: Route }) {
  const tab: Tab = TABS.includes(route.tab as Tab) ? (route.tab as Tab) : 'users'
  return (
    <>
      <PageHeader title="Admin" subtitle="Users, roles, the audit log, imports and deal stages. Business records are not shown here." />
      <div className="mb-5">
        <SegmentedTabs
          label="Admin sections"
          value={tab}
          onChange={(t) => navigate({ page: 'admin', ...(t === 'users' ? {} : { tab: t }) })}
          options={[
            { value: 'users', label: 'Users' },
            { value: 'audit', label: 'Audit log' },
            { value: 'import', label: 'Import' },
            { value: 'stages', label: 'Deal stages' },
          ]}
        />
      </div>
      {tab === 'users' ? <UsersTab /> : tab === 'audit' ? <AuditTab /> : tab === 'import' ? <ImportTab /> : <StagesTab />}
    </>
  )
}
