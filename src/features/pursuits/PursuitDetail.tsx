import { formatPeso } from '@shared/money'
import { Plus, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { ErrorState, Loading } from '@/components/ui/States'
import { DISCIPLINES, pursuitsApi, type Discipline, type StageTotal, type TerritoryRegions, type ThreadEntry } from '@/features/pursuits/api'
import { linesTotal, lineFromDraft, ratingToShow, toDraft, type Draft } from '@/features/pursuits/lines'
import { DISCIPLINE_LABEL, RATING_LABEL } from '@/features/pursuits/filters'
import { Estimate, RatingPill } from '@/features/pursuits/parts'
import { dateText } from '@/features/pursuits/text'
import { ApiError } from '@/lib/api'
import { routeHref } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useUiStore } from '@/store/useUiStore'

function Thread({ entries }: { entries: ThreadEntry[] }) {
  if (!entries.length) return <p className="text-[13px] text-muted">No updates yet. Post one to start the thread.</p>
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Activity thread">
      {entries.map((e) =>
        e.kind === 'stage_change' ? (
          <li key={e.id} className="rounded-lg bg-fill/60 px-3 py-2 text-[12.5px] text-muted">
            <span className="font-medium text-ink">{e.actor.name}</span> moved this from <b className="font-medium text-ink">{e.fromStage?.name}</b> to <b className="font-medium text-ink">{e.toStage?.name}</b>
            <time className="num ml-2 text-faint" dateTime={e.createdAt}>
              {new Date(e.createdAt).toLocaleString()}
            </time>
          </li>
        ) : (
          <li key={e.id} className="rounded-lg border border-line px-3 py-2">
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-ink">{e.actor.name}</span>
              <time className="num text-faint" dateTime={e.createdAt}>
                {new Date(e.createdAt).toLocaleString()}
              </time>
            </p>
            <p className="mt-1 text-[13px] whitespace-pre-wrap">{e.body}</p>
          </li>
        ),
      )}
    </ol>
  )
}

/**
 * One pursuit: its facts, the stage it is in, line items, linked records and the conversation. The
 * thread stays with the pursuit through every stage change, and the database writes each stage
 * change into it. Only people who may edit the account can post, move, or change lines.
 */
export function PursuitDetail({
  id,
  stages,
  regions,
  onClose,
  onChanged,
}: {
  id: string
  stages: StageTotal[]
  regions: TerritoryRegions | null
  onClose: () => void
  onChanged: () => void
}) {
  const data = useLoad(() => pursuitsApi.detail(id), `pursuit:${id}`)
  const showToast = useUiStore((s) => s.showToast)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const [nextKey, setNextKey] = useState(1000)
  const [post, setPost] = useState('')

  const d = data.state === 'ready' ? data.data : null
  const lines = drafts ?? (d ? d.lines.map(toDraft) : [])

  /** Runs a write, then reloads. Typed line edits are cleared only when the lines themselves were saved. */
  const run = async (what: () => Promise<unknown>, done?: string, clearDrafts = false) => {
    setBusy(true)
    setError(null)
    try {
      await what()
      data.reload()
      if (clearDrafts) setDrafts(null)
      onChanged()
      if (done) showToast({ message: done })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save. Try again.')
      data.reload()
    } finally {
      setBusy(false)
    }
  }

  const setLine = (key: number, patch: Partial<Draft>) => setDrafts(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const saveLines = (e: FormEvent) => {
    e.preventDefault()
    const parsed = lines.map(lineFromDraft)
    const bad = parsed.find((p) => !p.ok)
    if (bad && !bad.ok) return setError(bad.error)
    void run(() => pursuitsApi.saveLines(id, parsed.map((p) => (p.ok ? p.line : (null as never)))), 'Saved the line items.', true)
  }
  const submitPost = (e: FormEvent) => {
    e.preventDefault()
    if (!post.trim()) return
    void run(async () => {
      await pursuitsApi.post(id, post.trim())
      setPost('')
    })
  }
  const changeRegion = (regionId: string) => {
    if (!d) return
    void run(async () => {
      const a = await pursuitsApi.account(d.deal.account.id)
      await pursuitsApi.setRegion(d.deal.account.id, a.account.version, regionId || null)
    }, 'Region updated for the customer.')
  }

  return (
    <Dialog title={d?.deal.name ?? 'Pursuit'} onClose={onClose} wide>
      {data.state === 'loading' ? <Loading label="Loading the pursuit" /> : null}
      {data.state === 'error' ? <ErrorState message={data.error} onRetry={data.reload} /> : null}
      {d ? (
        <div className="flex flex-col gap-6">
          {error ? (
            <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
              {error}
            </p>
          ) : null}

          <dl className="m-0 grid grid-cols-2 gap-x-5 gap-y-4 text-[13px]">
            <div>
              <dt className="text-xs text-muted">Customer</dt>
              <dd className="m-0 mt-1">
                <a className="text-accent hover:underline" href={routeHref({ page: 'accounts', id: d.deal.account.id })}>
                  {d.deal.account.name}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Owner</dt>
              <dd className="m-0 mt-1">{d.deal.owner.name}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Stage</dt>
              <dd className="m-0 mt-1">
                {d.deal.canEdit ? (
                  <Select aria-label="Stage" value={d.deal.stage.id} disabled={busy} onChange={(e) => void run(() => pursuitsApi.moveStage(d.deal.id, d.deal.version, e.target.value), 'Moved. The move is in the thread.')} className="h-8 text-[13px]">
                    {stages.map((s) => (
                      <option key={s.stageId} value={s.stageId}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Pill tone="accent">{d.deal.stage.name}</Pill>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Estimate</dt>
              <dd className="m-0 mt-1">
                <Estimate minor={d.deal.amountMinor} className="font-medium" />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Winnability</dt>
              <dd className="m-0 mt-1">
                {d.deal.canEdit ? (
                  <Select
                    aria-label="Winnability"
                    value={d.deal.winnability ?? ''}
                    disabled={busy}
                    onChange={(e) => void run(() => pursuitsApi.setWinnability(d.deal.id, d.deal.version, (e.target.value || null) as 'high' | 'medium' | 'low' | null))}
                    className="h-8 text-[13px]"
                  >
                    <option value="">Unclassified</option>
                    {(['high', 'medium', 'low'] as const).map((w) => (
                      <option key={w} value={w}>
                        {RATING_LABEL[w]}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <RatingPill value={d.deal.winnability ?? 'unclassified'} />
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Pursuit amount tier</dt>
              <dd className="m-0 mt-1">
                <RatingPill value={d.customerTier} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Expected close</dt>
              <dd className="num m-0 mt-1">{dateText(d.deal.expectedCloseOn)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Territory{d.territory?.provisional ? ' (provisional)' : ''}</dt>
              <dd className="m-0 mt-1">{d.territory ? `${d.territory.id} ${d.territory.name}` : 'Unassigned'}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-xs text-muted">Region, set on the customer</dt>
              <dd className="m-0 mt-1">
                {d.deal.canEdit && regions ? (
                  <Select aria-label="Region" value={d.region?.id ?? ''} disabled={busy} onChange={(e) => changeRegion(e.target.value)} className="h-8 text-[13px]">
                    <option value="">Unassigned</option>
                    {regions.territories.map((t) => (
                      <optgroup key={t.id} label={`${t.id} ${t.name}`}>
                        {t.regions.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.code} · {r.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                ) : (
                  (d.region ? `${d.region.code} · ${d.region.name}` : 'Unassigned')
                )}
              </dd>
            </div>
          </dl>

          <section aria-label="Line items">
            <h3 className="mb-2 text-[13px] font-medium">Line items</h3>
            {lines.length === 0 && !d.deal.canEdit ? <p className="text-[13px] text-muted">No line items. Discipline and profitability are Unclassified.</p> : null}
            {d.deal.canEdit ? (
              <form onSubmit={saveLines} className="flex flex-col gap-2" aria-label="Edit line items">
                {lines.map((l, i) => (
                  <div key={l.key} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border border-line p-2.5 sm:grid-cols-[2fr_1.5fr_1.3fr_0.8fr_auto]">
                    <Input aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} placeholder="What is it" className="col-span-2 sm:col-span-1" />
                    <Select aria-label={`Line ${i + 1} discipline`} value={l.discipline} onChange={(e) => setLine(l.key, { discipline: e.target.value as Discipline | '' })} className="text-[13px]">
                      <option value="">Unclassified</option>
                      {DISCIPLINES.map((x) => (
                        <option key={x} value={x}>
                          {DISCIPLINE_LABEL[x]}
                        </option>
                      ))}
                    </Select>
                    <Input aria-label={`Line ${i + 1} estimate`} inputMode="decimal" value={l.estimate} onChange={(e) => setLine(l.key, { estimate: e.target.value })} placeholder="Estimate ₱" />
                    <Input aria-label={`Line ${i + 1} expected margin`} inputMode="decimal" value={l.margin} onChange={(e) => setLine(l.key, { margin: e.target.value })} placeholder="Margin %" />
                    <IconButton label={`Remove line ${i + 1}`} onClick={() => setDrafts(lines.filter((x) => x.key !== l.key))}>
                      <Trash2 className="size-4" aria-hidden="true" />
                    </IconButton>
                    <p className="col-span-full text-xs text-faint">
                      Profitability: {ratingToShow(l) ? <RatingPill value={ratingToShow(l)!} /> : <span className="italic">set when saved</span>}
                    </p>
                  </div>
                ))}
                {linesTotal(lines) !== null ? (
                  <p className="num text-xs text-muted" data-testid="lines-total">
                    Lines total {formatPeso(linesTotal(lines)!)}
                    {d.deal.amountMinor !== null && linesTotal(lines) !== d.deal.amountMinor ? ` · differs from the pursuit estimate ${formatPeso(d.deal.amountMinor)}` : ''}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => {
                      setDrafts([...lines, { key: nextKey, description: '', discipline: '', estimate: '', margin: '', itemId: null, rating: null, savedMargin: '' }])
                      setNextKey(nextKey + 1)
                    }}
                    disabled={lines.length >= 50}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Add line
                  </Button>
                  <Button type="submit" variant="primary" disabled={busy || drafts === null}>
                    Save line items
                  </Button>
                  <p className="text-xs text-faint">Saving replaces the whole list. If a colleague is editing too, reload first.</p>
                </div>
              </form>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {d.lines.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-[13px]">
                    <span>{l.description}</span>
                    <span className="flex items-center gap-2 text-xs text-muted">
                      {l.discipline ? DISCIPLINE_LABEL[l.discipline] : 'Unclassified'}
                      <Estimate minor={l.estimateMinor} />
                      <RatingPill value={l.profitability} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Linked records">
            <h3 className="mb-2 text-[13px] font-medium">Linked records</h3>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px] text-muted">
              {d.followUps.map((f) => (
                <li key={f.id}>
                  Follow-up: <span className="text-ink">{f.subject}</span> <span className="num">{dateText(f.dueOn)}</span> · {f.assignedTo}
                </li>
              ))}
              {d.quotes?.map((q) => (
                <li key={q.id}>
                  Quote {q.number ?? '(draft)'} · {q.status}
                </li>
              ))}
              {d.orders?.map((o) => (
                <li key={o.id}>
                  Sales order {o.number ?? '(draft)'} · {o.status} · {o.customerPoNo ? `customer PO ${o.customerPoNo} on ${dateText(o.customerPoOn)}` : 'no customer PO recorded'}
                </li>
              ))}
              {!d.followUps.length && !d.quotes?.length && !d.orders?.length ? <li>Nothing linked yet.</li> : null}
            </ul>
          </section>

          <section aria-label="Activity">
            <h3 className="mb-2 text-[13px] font-medium">Activity</h3>
            <Thread entries={d.thread} />
            {d.deal.canEdit && !d.deal.archivedAt ? (
              <form onSubmit={submitPost} className="mt-3 flex flex-col gap-2" aria-label="Post an update">
                <Textarea aria-label="Update" value={post} onChange={(e) => setPost(e.target.value)} placeholder="Post an update for the team" className="min-h-20" maxLength={4000} />
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" disabled={busy || !post.trim()}>
                    Post update
                  </Button>
                </div>
              </form>
            ) : (
              <p className="mt-3 text-xs text-faint">You can read this thread. Only people who edit this customer can post.</p>
            )}
          </section>
        </div>
      ) : null}
    </Dialog>
  )
}
