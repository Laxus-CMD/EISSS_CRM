import { Building2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ThemesButton, ThemeSegmented } from '@/app/ThemeToggle'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/Field'
import { ApiError } from '@/lib/api'
import { useAuthStore } from '@/store/useAuthStore'

/** Email and password only. There is no sign-up: an admin creates every account. */
export default function LoginPage() {
  const signIn = useAuthStore((s) => s.signIn)
  const notice = useAuthStore((s) => s.notice)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setFields({})
    try {
      await signIn(email, password)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.')
      if (err instanceof ApiError) setFields(err.fields)
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-svh place-items-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-accent-fill text-on-accent shadow-thumb">
            <Building2 className="size-5" aria-hidden="true" />
          </span>
          <div className="flex-1">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">EISSS CRM</h1>
            <p className="text-[13px] text-muted">Sign in with your work account.</p>
          </div>
          <ThemesButton />
        </div>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-6 shadow-card">
          {notice ? (
            <p role="status" className="rounded-xl bg-warn/10 px-3.5 py-2.5 text-[13px] text-warn">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
              {error}
            </p>
          ) : null}
          <Label label="Work email">
            <Input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={fields.email ? true : undefined}
              aria-describedby={fields.email ? 'email-error' : undefined}
              autoFocus
            />
            {fields.email ? (
              <span id="email-error" className="text-xs text-bad">
                {fields.email}
              </span>
            ) : null}
          </Label>
          <Label label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={fields.password ? true : undefined}
            />
          </Label>
          <Button type="submit" variant="primary" size="lg" disabled={busy || !email || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
          <p className="text-[12.5px] text-muted">No account? Ask an admin to create one. There is no public sign-up.</p>
        </form>
        <div className="mt-6 flex justify-center">
          <ThemeSegmented showLabels="wide" />
        </div>
      </div>
    </main>
  )
}
