import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { get, post } from '@/lib/api'
import { navigate, routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useAuthStore } from '@/store/useAuthStore'

interface Entity { id: string; name: string; currency: string; isSample: boolean }
interface Account { id: string; code: string; name: string }
interface Period { id: string; startsOn: string; endsOn: string; closedAt: string | null; version: number }
interface Setup { accounts: Account[]; periods: Period[] }
interface Line { accountId: string; debitMinor: string; creditMinor: string }
interface Journal { id: string; memo: string; entryOn: string; lines: Line[] }
const base = '/accounting/entities'
const input = 'border border-line bg-surface rounded px-2 py-1 text-ink'

export default function AccountingPage({ route }: { route: Route }) {
  const entities = useLoad(() => get<{ entities: Entity[] }>(base), base)
  if (!entities.data) return <p role="status">{entities.error ?? 'Loading accounting…'}</p>
  const entity = entities.data.entities.find(e => e.id === route.id) ?? entities.data.entities[0]
  return <section className="space-y-4"><h1 className="text-2xl font-semibold">Accounting</h1>
    {entity ? <><label>Legal entity <select className={input} value={entity.id} onChange={e => navigate({ ...route, id: e.target.value })}>
      {entities.data.entities.map(e => <option key={e.id} value={e.id}>{e.name} · {e.currency}{e.isSample && ' · Sample'}</option>)}</select></label>
      <Ledger key={entity.id} entity={entity} tab={route.tab ?? 'setup'} /></> : <p>No legal entities configured.</p>}
  </section>
}

function Ledger({ entity, tab }: { entity: Entity; tab: string }) {
  const path = base + '/' + entity.id
  const setup = useLoad(() => get<Setup>(path + '/setup'), path)
  const caps = useAuthStore(s => s.me?.caps)
  const [message, setMessage] = useState('')
  return <div className="space-y-4"><nav aria-label="Accounting sections" className="flex gap-4">
    {['setup', 'journals'].map(t => <a key={t} aria-current={tab === t ? 'page' : undefined} className="underline capitalize" href={routeHref({ page: 'accounting', id: entity.id, tab: t })}>{t}</a>)}</nav>
    {!setup.data ? <p>{setup.error ?? 'Loading setup…'}</p> : tab === 'journals' ?
      <Journals path={path} accounts={setup.data.accounts} canPost={!!caps?.journalPost} canReverse={!!caps?.accountingClose} /> :
      <><h2>Chart of accounts</h2><ul>{setup.data.accounts.map(a => <li key={a.id}>{a.code} · {a.name}</li>)}</ul>
        <h2>Accounting periods</h2>{setup.data.periods.map(p => <div key={p.id} className="flex flex-wrap items-center gap-3">{p.startsOn} – {p.endsOn} · {p.closedAt ? 'Closed' : 'Open'}
          {!p.closedAt && caps?.accountingClose && <Button onClick={async () => {
            if (!window.confirm('Close this period and prevent further postings?')) return
            try { await post(path + '/periods/' + p.id + '/close', { version: p.version }); setMessage('Period closed.'); setup.reload() }
            catch (e) { setMessage(String(e)) }
          }}>Close period</Button>}</div>)}</>}
    <p role="status">{message}</p></div>
}

function Journals({ path, accounts, canPost, canReverse }: { path: string; accounts: Account[]; canPost: boolean; canReverse: boolean }) {
  const [journal, show] = useState<Journal | null>(null)
  const [count, setCount] = useState(2)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  async function submit(event: FormEvent<HTMLFormElement>, operation: 'find' | 'post' | 'reverse') {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const value = (name: string) => String(data.get(name) ?? '')
    setBusy(true)
    setMessage('')
    try {
      let result: { journal: Journal }
      if (operation === 'find') result = await get(path + '/journals/' + encodeURIComponent(value('id').trim()))
      else {
        const body = { requestId, entryOn: value('date'), memo: value('memo') }
        result = operation === 'reverse' ? await post(path + '/journals/' + journal!.id + '/reverse', body) :
          await post(path + '/journals', { ...body, lines: Array.from({ length: count }, (_, i) => ({
            accountId: value('account' + i), debitMinor: value('debit' + i) || '0', creditMinor: value('credit' + i) || '0',
          })) })
        form.reset()
        setRequestId(crypto.randomUUID())
        setMessage('Journal posted.')
      }
      show(result.journal)
    } catch (e) { setMessage(String(e)) } finally { setBusy(false) }
  }
  const fields = <><label>Posting date <input className={input} required type="date" name="date" /></label> <label>Memo <input className={input} required maxLength={500} name="memo" /></label></>
  return <div className="space-y-4">
    <form onSubmit={e => void submit(e, 'find')}><label>Journal ID <input required name="id" className={input} /></label> <Button disabled={busy} type="submit">Find journal</Button></form>
    {journal && <article><h2>{journal.memo}</h2><p>{journal.entryOn} · {journal.id}</p><table><caption>Journal lines in centavos</caption><thead><tr><th>Account</th><th>Debit</th><th>Credit</th></tr></thead><tbody>{journal.lines.map((l, i) => <tr key={i}><td>{accounts.find(a => a.id === l.accountId)?.name ?? l.accountId}</td><td>{l.debitMinor}</td><td>{l.creditMinor}</td></tr>)}</tbody></table>
    {canReverse && <form onSubmit={e => void submit(e, 'reverse')}>{fields} <Button disabled={busy} type="submit">Post reversal</Button></form>}</article>}
    {canPost && <form className="space-y-2" onSubmit={e => void submit(e, 'post')}><h2>Manual journal</h2>{fields}
      {Array.from({ length: count }, (_, i) => <fieldset key={i} className="flex flex-wrap gap-2"><legend>Line {i + 1}</legend><label>Account <select required className={input} name={'account' + i}><option value="">Select account</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></label>
        {['debit', 'credit'].map(side => <label key={side} className="capitalize">{side} (centavos) <input className={input} size={10} inputMode="numeric" pattern="0|[1-9][0-9]*" name={side + i} /></label>)}</fieldset>)}
      <Button disabled={count >= 100} onClick={() => setCount(count + 1)}>Add line</Button> <Button disabled={count <= 2} onClick={() => setCount(count - 1)}>Remove last line</Button> <Button disabled={busy} type="submit" variant="primary">Post journal</Button></form>}
    <p role="status">{message}</p></div>
}
