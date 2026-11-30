import { useState } from 'react'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { PERSONAS, session } from './handler'

/**
 * The app under a notice that says what this is. The demo opens on the sign-in screen. The demo
 * account may switch which role it looks through, and the admin account is fixed to the Admin role.
 * The persona is read from the session on every render, so it is right after signing in again.
 */
export function DemoShell() {
  const [version, setVersion] = useState(0)
  const signedIn = useAuthStore((s) => s.phase === 'signed-in')
  // A test that sets the session directly has no account, and keeps the switch.
  const canSwitch = session.account ? session.account.canSwitchRole : true
  const change = async (id: string) => {
    session.persona = id
    await useAuthStore.getState().check()
    setVersion((v) => v + 1)
  }
  return (
    <>
      <div role="region" aria-label="Demo notice" className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line bg-surface px-4 py-1.5 text-[12.5px] text-ink">
        <span className="font-medium">Demo with synthetic data. Nothing is saved. Read only.</span>
        {signedIn && canSwitch ? (
          <label className="flex items-center gap-2 text-muted">
            View as
            <select aria-label="View as" value={session.persona} onChange={(e) => void change(e.target.value)} className="rounded border border-line bg-surface px-1.5 py-0.5 text-ink">
              {PERSONAS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
        ) : signedIn ? (
          <span className="text-muted">Signed in as {session.account?.name}, with the Admin role</span>
        ) : (
          <span className="text-muted">Sign in with a demo account to look around</span>
        )}
      </div>
      <App key={version} />
    </>
  )
}
