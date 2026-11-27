import { ROLE_INFO, ROLES, type Role } from '@shared/access'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label } from '@/components/ui/Field'
import { ApiError } from '@/lib/api'
import { useMe } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { adminApi, type UserRecord } from './api'

function RoleChecklist({ value, onChange, disabled }: { value: Role[]; onChange: (r: Role[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="m-0 grid gap-1.5 border-0 p-0 sm:grid-cols-2" disabled={disabled}>
      <legend className="mb-1.5 p-0 text-[13px] font-medium text-muted">Roles</legend>
      {ROLES.map((r) => (
        <label key={r} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-fill">
          <input
            type="checkbox"
            className="mt-1 accent-(--accent-primary)"
            checked={value.includes(r)}
            onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))}
          />
          <span>
            <span className="block text-[13.5px] font-medium">{ROLE_INFO[r].label}</span>
            <span className="block text-xs text-muted">{ROLE_INFO[r].summary}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

const roleNames = (roles: Role[]) => roles.map((r) => ROLE_INFO[r].label).join(', ')

/** Adds a user. The admin sets a first password and passes it on in person. */
export function NewUserDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (u: UserRecord) => void }) {
  const track = useSaveStore((s) => s.track)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [roles, setRoles] = useState<Role[]>(['employee'])
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { user } = await track('user:new', 'New user', () => adminApi.create({ email, name, password, roles }))
      onCreated(user)
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Could not save.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="Add user" onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error.message}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required aria-invalid={error?.fields.name ? true : undefined} />
            {error?.fields.name ? <span className="text-xs text-bad">{error.fields.name}</span> : null}
          </Label>
          <Label label="Work email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-invalid={error?.fields.email ? true : undefined} />
            {error?.fields.email ? <span className="text-xs text-bad">{error.fields.email}</span> : null}
          </Label>
        </div>
        <Label label="First password (12 or more characters)">
          <Input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={error?.fields.password ? true : undefined} />
          {error?.fields.password ? <span className="text-xs text-bad">{error.fields.password}</span> : null}
          <span className="text-xs font-normal text-faint">Give it to them in person. They can change it after signing in.</span>
        </Label>
        <RoleChecklist value={roles} onChange={setRoles} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Adding…' : 'Add user'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** One user: details, roles and access. Every save names the version it was made from. */
export function EditUserDialog({ user: initial, onClose, onChanged }: { user: UserRecord; onClose: () => void; onChanged: (u: UserRecord) => void }) {
  const me = useMe()
  const track = useSaveStore((s) => s.track)
  const self = me?.user.id === initial.id
  const [user, setUser] = useState(initial)
  /** The version the form is based on. After a conflict it moves to the newer one. */
  const [base, setBase] = useState(initial.version)
  const [name, setName] = useState(initial.name)
  const [email, setEmail] = useState(initial.email)
  const [roles, setRoles] = useState<Role[]>(initial.roles)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const [conflict, setConflict] = useState<{ message: string; theirs: UserRecord } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)

  const apply = (u: UserRecord) => {
    setUser(u)
    setBase(u.version)
    onChanged(u)
  }

  const run = async (label: string, call: () => Promise<{ user: UserRecord }>) => {
    setBusy(true)
    setError(null)
    setConflict(null)
    try {
      const { user: u } = await track(`user:${user.id}`, label, call)
      apply(u)
      return true
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, 'Could not save.')
      if (e.status === 409 && e.current) {
        const theirs = e.current as UserRecord
        setUser(theirs)
        setBase(theirs.version)
        setConflict({ message: e.message, theirs })
      } else {
        setError(e)
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  const detailsChanged = name !== user.name || email !== user.email
  const rolesChanged = roleNames([...roles].sort()) !== roleNames([...user.roles].sort())

  return (
    <Dialog title={user.name} onClose={onClose} wide>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <Pill tone={user.isActive ? 'good' : 'bad'}>{user.isActive ? 'Active' : 'Access off'}</Pill>
          <span>Version {user.version}</span>
          <span>· Last sign-in {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'never'}</span>
          {user.employee ? <span>· Employee record: {user.employee.fullName}</span> : <span>· No employee record linked</span>}
        </div>

        {conflict ? (
          <ConflictNote
            message={conflict.message}
            fields={[
              { label: 'Name', theirs: conflict.theirs.name, mine: name },
              { label: 'Email', theirs: conflict.theirs.email, mine: email },
              { label: 'Roles', theirs: roleNames(conflict.theirs.roles), mine: roleNames(roles) },
              { label: 'Access', theirs: conflict.theirs.isActive ? 'Active' : 'Access off', mine: user.isActive ? 'Active' : 'Access off' },
            ]}
          />
        ) : null}
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error.message}
          </p>
        ) : null}

        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void run('User details', () => adminApi.update(user.id, { version: base, name, email }))
          }}
        >
          <h3 className="text-[15px] font-semibold">Details</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Label label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} aria-invalid={error?.fields.name ? true : undefined} />
              {error?.fields.name ? <span className="text-xs text-bad">{error.fields.name}</span> : null}
            </Label>
            <Label label="Work email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={error?.fields.email ? true : undefined} />
              {error?.fields.email ? <span className="text-xs text-bad">{error.fields.email}</span> : null}
            </Label>
          </div>
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={busy || !detailsChanged}>
              Save details
            </Button>
          </div>
        </form>

        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void run('Roles', () => adminApi.roles(user.id, base, roles))
          }}
        >
          <h3 className="text-[15px] font-semibold">Roles</h3>
          {self ? <p className="text-[13px] text-muted">You cannot change your own roles. Ask another admin.</p> : null}
          <RoleChecklist value={roles} onChange={setRoles} disabled={self} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={busy || self || !rolesChanged}>
              Save roles
            </Button>
          </div>
        </form>

        <section className="flex flex-col gap-3">
          <h3 className="text-[15px] font-semibold">Access</h3>
          {self ? (
            <p className="text-[13px] text-muted">You cannot turn off your own access or reset your own password here.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {user.isActive ? (
                  confirmOff ? (
                    <>
                      <span className="text-[13px] text-muted">They are signed out everywhere at once.</span>
                      <Button
                        variant="destructive"
                        disabled={busy}
                        onClick={async () => {
                          if (await run('Turn off access', () => adminApi.disable(user.id, base))) setConfirmOff(false)
                        }}
                      >
                        Turn off access
                      </Button>
                      <Button onClick={() => setConfirmOff(false)}>Keep access</Button>
                    </>
                  ) : (
                    <Button variant="danger" onClick={() => setConfirmOff(true)}>
                      Turn off access…
                    </Button>
                  )
                ) : (
                  <Button variant="primary" disabled={busy} onClick={() => void run('Turn on access', () => adminApi.enable(user.id, base))}>
                    Turn access back on
                  </Button>
                )}
              </div>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (await run('Password reset', () => adminApi.resetPassword(user.id, base, password))) setPassword('')
                }}
              >
                <Label label="New password" className="min-w-56 flex-1">
                  <Input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={error?.fields.password ? true : undefined} />
                  {error?.fields.password ? <span className="text-xs text-bad">{error.fields.password}</span> : null}
                </Label>
                <Button type="submit" disabled={busy || password.length === 0}>
                  Reset password
                </Button>
              </form>
            </>
          )}
        </section>
      </div>
    </Dialog>
  )
}
