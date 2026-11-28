import { useState } from 'react'
import App from '@/app/App'
import { useAuthStore } from '@/store/useAuthStore'
import { PERSONAS, session } from './handler'

/** The app under a notice that says what this is, with a switch for who the viewer pretends to be. */
export function DemoShell() {
  const [persona, setPersona] = useState(session.persona)
  const [version, setVersion] = useState(0)
  const change = async (id: string) => {
    session.persona = id
    setPersona(id)
    await useAuthStore.getState().check()
    setVersion((v) => v + 1)
  }
  return (
    <>
      <div role="region" aria-label="Demo notice" className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line bg-surface px-4 py-1.5 text-[12.5px] text-ink">
        <span className="font-medium">Demo with synthetic data. Nothing is saved. Read only.</span>
        <label className="flex items-center gap-2 text-muted">
          View as
          <select aria-label="View as" value={persona} onChange={(e) => void change(e.target.value)} className="rounded border border-line bg-surface px-1.5 py-0.5 text-ink">
            {PERSONAS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      </div>
      <App key={version} />
    </>
  )
}
