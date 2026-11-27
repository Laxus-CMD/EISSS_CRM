import { Archive, ArrowLeft, Pencil, Plus, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading, NotBuiltState } from '@/components/ui/States'
import { ApiError } from '@/lib/api'
import { routeHref } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useSaveStore } from '@/store/useSaveStore'
import { useUiStore } from '@/store/useUiStore'
import { AccountDialog } from './AccountDialog'
import { accountsApi, contactsApi, kindLabel, type Account, type Contact } from './api'
import { ContactDialog } from './ContactDialog'
import { AccountDeals } from '@/features/crm/AccountDeals'
import { ActivityPanel } from '@/features/crm/ActivityPanel'

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 truncate">{children}</dd>
    </div>
  )
}

const dash = <span className="text-faint">Not set</span>

function Contacts({ account }: { account: Account }) {
  const list = useLoad(() => contactsApi.list({ account: account.id }), `contacts:${account.id}:${account.version}`)
  const [editing, setEditing] = useState<Contact | 'new' | null>(null)
  const track = useSaveStore((s) => s.track)
  const showToast = useUiStore((s) => s.showToast)

  const archive = async (c: Contact) => {
    try {
      const { contact } = await track(`contact:${c.id}`, `Archive ${c.fullName}`, () => contactsApi.archive(c.id, c.version))
      list.reload()
      showToast({
        message: `Archived ${c.fullName}.`,
        undo: () =>
          void track(`contact:${c.id}`, `Restore ${c.fullName}`, () => contactsApi.restore(contact.id, contact.version)).then(
            () => list.reload(),
            (err: unknown) => showToast({ message: `Could not undo: ${err instanceof ApiError ? err.message : 'unknown error'}` }),
          ),
      })
    } catch (err) {
      showToast({ message: `Not archived: ${err instanceof ApiError ? err.message : 'unknown error'}` })
      list.reload()
    }
  }

  return (
    <Card>
      <CardHeader
        title="Contacts"
        meta={list.state === 'ready' ? `${list.data.total} open` : undefined}
        actions={
          account.canEdit && !account.archivedAt ? (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus className="size-3.5" aria-hidden="true" />
              Add contact
            </Button>
          ) : null
        }
      />
      {list.state === 'loading' ? <Loading label="Loading contacts" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.contacts.length === 0 ? (
          <EmptyState title="No contacts yet">{account.canEdit && !account.archivedAt ? 'Add the people you deal with here.' : null}</EmptyState>
        ) : (
          <ul className="m-0 grid list-none gap-px p-0">
            {list.data.contacts.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-2 py-2 hover:bg-fill">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.fullName}</span>
                  <span className="block truncate text-xs text-muted">{[c.jobTitle, c.email, c.phone].filter(Boolean).join(' · ') || 'No details yet'}</span>
                </span>
                {c.isSample ? <SampleBadge /> : null}
                {c.canEdit ? (
                  <span className="flex gap-1">
                    <Button size="sm" variant="subtle" onClick={() => setEditing(c)} aria-label={`Edit ${c.fullName}`}>
                      <Pencil className="size-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                    <Button size="sm" variant="subtle" onClick={() => void archive(c)} aria-label={`Archive ${c.fullName}`}>
                      <Archive className="size-3.5" aria-hidden="true" />
                      Archive
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )
      ) : null}
      {editing ? (
        <ContactDialog
          accountId={account.id}
          contact={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(c) => {
            setEditing(null)
            showToast({ message: `Saved ${c.fullName}.` })
            list.reload()
          }}
        />
      ) : null}
    </Card>
  )
}

/**
 * Customer 360: one page for everything about an account. Phase 1 has the account and its
 * contacts. The rest are placeholders that say when they arrive, never a made-up number.
 */
export default function AccountPage({ id }: { id: string }) {
  const res = useLoad(() => accountsApi.get(id), `account:${id}`)
  const [editing, setEditing] = useState(false)
  const track = useSaveStore((s) => s.track)
  const showToast = useUiStore((s) => s.showToast)

  const back = (
    <a href={routeHref({ page: 'accounts' })} className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline">
      <ArrowLeft className="size-4" aria-hidden="true" />
      Accounts
    </a>
  )

  if (res.state === 'loading') return <>{back}<Loading label="Loading the account" /></>
  if (res.state === 'error') return <>{back}<ErrorState message={res.error} onRetry={res.reload} /></>
  const a = res.data.account
  const set = (account: Account) => res.set({ account })

  const toggleArchive = async () => {
    const archiving = !a.archivedAt
    try {
      const { account } = await track(`account:${a.id}`, `${archiving ? 'Archive' : 'Restore'} ${a.name}`, () =>
        archiving ? accountsApi.archive(a.id, a.version) : accountsApi.restore(a.id, a.version),
      )
      set(account)
      showToast({
        message: archiving ? `Archived ${a.name}. It is hidden from lists and search.` : `Restored ${a.name}.`,
        undo: () =>
          void track(`account:${a.id}`, `Undo for ${a.name}`, () =>
            archiving ? accountsApi.restore(account.id, account.version) : accountsApi.archive(account.id, account.version),
          ).then(
            (r) => set(r.account),
            (err: unknown) => showToast({ message: `Could not undo: ${err instanceof ApiError ? err.message : 'unknown error'}` }),
          ),
      })
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.current) set(err.current as Account)
      showToast({ message: `Nothing changed: ${err instanceof ApiError ? err.message : 'unknown error'}` })
    }
  }

  return (
    <>
      {back}
      <PageHeader
        title={a.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>{kindLabel(a)}</span>
            {a.archivedAt ? <Pill tone="neutral">Archived</Pill> : <Pill tone="good">Open</Pill>}
            {a.isSample ? <SampleBadge /> : null}
          </span>
        }
        actions={
          <>
            {a.canEdit || a.canReassign ? (
              <Button onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden="true" />
                {a.canEdit ? 'Edit' : 'Change owner'}
              </Button>
            ) : null}
            {a.canEdit ? (
              <Button variant={a.archivedAt ? 'primary' : 'danger'} onClick={() => void toggleArchive()}>
                {a.archivedAt ? <RotateCcw className="size-4" aria-hidden="true" /> : <Archive className="size-4" aria-hidden="true" />}
                {a.archivedAt ? 'Restore' : 'Archive'}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="@container">
          <CardHeader title="Details" meta={`Version ${a.version}`} />
          <dl className="m-0 grid grid-cols-1 gap-4 @[28rem]:grid-cols-2">
            <Detail label="Owner">
              {a.owner.name}
              {a.owner.isActive ? null : <Pill tone="warn" className="ml-2">No access</Pill>}
            </Detail>
            <Detail label="Phone">{a.phone ?? dash}</Detail>
            <Detail label="Email">{a.email ?? dash}</Detail>
            <Detail label="Website">
              {a.website ? (
                <a className="text-accent hover:underline" href={a.website} target="_blank" rel="noreferrer noopener">
                  {a.website}
                </a>
              ) : (
                dash
              )}
            </Detail>
          </dl>
          {a.notes ? <p className="mt-4 whitespace-pre-wrap text-[13.5px] text-muted">{a.notes}</p> : null}
        </Card>
        <Contacts account={a} />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <AccountDeals key={a.id} accountId={a.id} canAdd={a.canEdit && !a.archivedAt} />
        <ActivityPanel parent={{ accountId: a.id }} canAdd={a.canEdit && !a.archivedAt} />
      </div>

      <h2 className="mt-8 mb-3 text-[15px] font-semibold">Orders and money</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <NotBuiltState title="Sales orders" phase={4} />
        <NotBuiltState title="Invoices" phase={3}>Invoiced amounts, with how many invoices they cover.</NotBuiltState>
        <NotBuiltState title="Payments received" phase={3} />
        <NotBuiltState title="Balance" phase={3}>No balance is shown until invoices and payments exist.</NotBuiltState>
      </div>

      {editing ? (
        <AccountDialog
          account={a}
          onClose={() => setEditing(false)}
          onSaved={(account) => {
            setEditing(false)
            set(account)
            showToast({ message: `Saved ${account.name}.` })
          }}
        />
      ) : null}
    </>
  )
}
