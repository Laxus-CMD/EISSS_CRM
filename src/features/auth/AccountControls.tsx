import { KeyRound, LogOut } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label } from '@/components/ui/Field'
import { ApiError, post } from '@/lib/api'
import { useAuthStore, useMe } from '@/store/useAuthStore'
import { useSaveStore } from '@/store/useSaveStore'
import { useUiStore } from '@/store/useUiStore'

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const showToast = useUiStore((s) => s.showToast)
  const track = useSaveStore((s) => s.track)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await track('me:password', 'Password', () => post('/auth/password', { currentPassword: current, newPassword: next }))
      showToast({ message: 'Password changed. Your other devices are signed out.' })
      onClose()
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Could not save.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="Change password" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error.message}
          </p>
        ) : null}
        <Label label="Current password">
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          {error?.fields.currentPassword ? <span className="text-xs text-bad">{error.fields.currentPassword}</span> : null}
        </Label>
        <Label label="New password (12 or more characters)">
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          {error?.fields.newPassword ? <span className="text-xs text-bad">{error.fields.newPassword}</span> : null}
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !current || !next}>
            Change password
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** The signed-in person, with change password and sign out. */
export function AccountControls() {
  const me = useMe()
  const signOut = useAuthStore((s) => s.signOut)
  const unsaved = useSaveStore((s) => s.failed.length + s.inFlight)
  const [changing, setChanging] = useState(false)
  if (!me) return null
  return (
    <div className="flex min-w-0 items-center gap-1 lg:group-data-[collapsed=true]/side:flex-col">
      <span className="min-w-0 flex-1 truncate pl-0.5 lg:group-data-[collapsed=true]/side:sr-only" title={me.user.email}>
        <span className="block truncate font-medium text-ink">{me.user.name}</span>
      </span>
      <IconButton label="Change password" onClick={() => setChanging(true)}>
        <KeyRound className="size-4" aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Sign out"
        onClick={() => {
          if (unsaved && !window.confirm('Some changes are not saved. Sign out anyway?')) return
          void signOut()
        }}
      >
        <LogOut className="size-4" aria-hidden="true" />
      </IconButton>
      {changing ? <PasswordDialog onClose={() => setChanging(false)} /> : null}
    </div>
  )
}
