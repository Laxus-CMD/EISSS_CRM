import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Input } from '@/components/ui/Field'
import { ErrorState, Loading } from '@/components/ui/States'
import { ApiError } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useSaveStore } from '@/store/useSaveStore'
import { crmApi, type Stage } from './api'

/** Add, rename, reorder (with buttons, so it works by keyboard) and archive open stages. */
export function StagesDialog({ onClose }: { onClose: () => void }) {
  const list = useLoad(() => crmApi.stages(true), 'stages-all')
  const [name, setName] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const track = useSaveStore((s) => s.track)

  const run = async (label: string, call: () => Promise<unknown>) => {
    setError(null)
    try {
      await track(`stages:${label}`, label, call)
    } catch (err) {
      setError(err instanceof ApiError ? (Object.values(err.fields)[0] ?? err.message) : 'Could not save.')
    }
    list.reload()
  }

  const add = async (e: FormEvent) => {
    e.preventDefault()
    await run('New stage', () => crmApi.createStage(name))
    setName('')
  }

  const open = list.state === 'ready' ? list.data.stages.filter((s) => s.kind === 'open' && !s.archivedAt) : []
  /** Swap positions with the neighbour. Two versioned saves, one after the other. */
  const shift = async (s: Stage, dir: -1 | 1) => {
    const other = open[open.indexOf(s) + dir]
    if (!other) return
    await run(`Move ${s.name}`, async () => {
      await crmApi.updateStage(s.id, s.version, { position: other.position })
      await crmApi.updateStage(other.id, other.version, { position: s.position })
    })
  }

  return (
    <Dialog title="Deal stages" onClose={onClose} wide>
      {error ? (
        <p role="alert" className="mb-3 rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
          {error}
        </p>
      ) : null}
      {list.state === 'loading' ? <Loading /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        <ul className="m-0 mb-4 grid list-none gap-1.5 p-0">
          {list.data.stages.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-fill">
              <Input
                aria-label={`Name of ${s.name}`}
                value={names[s.id] ?? s.name}
                onChange={(e) => setNames({ ...names, [s.id]: e.target.value })}
                className="min-w-40 flex-1"
                disabled={Boolean(s.archivedAt)}
              />
              {names[s.id] !== undefined && names[s.id] !== s.name ? (
                <Button size="sm" variant="primary" onClick={() => void run(`Rename ${s.name}`, () => crmApi.updateStage(s.id, s.version, { name: names[s.id]! })).then(() => {
                    const { [s.id]: _done, ...rest } = names
                    setNames(rest)
                  })}>
                  Save name
                </Button>
              ) : null}
              <Pill tone={s.kind === 'won' ? 'good' : s.kind === 'lost' ? 'neutral' : 'accent'}>{s.kind === 'open' ? 'Open' : s.kind === 'won' ? 'Won outcome' : 'Lost outcome'}</Pill>
              <span className="text-xs text-muted num">{s.openDeals === 1 ? '1 deal' : `${s.openDeals} deals`}</span>
              {s.kind === 'open' && !s.archivedAt ? (
                <>
                  <IconButton label={`Move ${s.name} up`} onClick={() => void shift(s, -1)} disabled={open.indexOf(s) === 0}>
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </IconButton>
                  <IconButton label={`Move ${s.name} down`} onClick={() => void shift(s, 1)} disabled={open.indexOf(s) === open.length - 1}>
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </IconButton>
                  <Button size="sm" variant="subtle" onClick={() => void run(`Archive ${s.name}`, () => crmApi.archiveStage(s.id, s.version))}>
                    Archive
                  </Button>
                </>
              ) : s.archivedAt ? (
                <Button size="sm" variant="subtle" onClick={() => void run(`Restore ${s.name}`, () => crmApi.restoreStage(s.id, s.version))}>
                  Restore
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={add} className="flex gap-2">
        <Input aria-label="New stage name" placeholder="New stage name" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!name.trim()}>
          <Plus className="size-4" aria-hidden="true" />
          Add stage
        </Button>
      </form>
    </Dialog>
  )
}
