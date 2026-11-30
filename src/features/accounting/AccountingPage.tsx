import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { Label, Select } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { SectionNav } from '@/components/ui/Tabs'
import { ApiError, get, post } from '@/lib/api'
import { navigate, routeHref, type Route } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useAuthStore } from '@/store/useAuthStore'
import { ChartConfig, MappingConfig, TaxRateConfig } from './Config'
import { Documents } from './Documents'
import { Reports } from './Reports'

interface Entity { id: string; name: string; currency: string; isSample: boolean }
interface Account { id: string; code: string; name: string }
interface Period { id: string; startsOn: string; endsOn: string; closedAt: string | null; version: number }
interface Setup { accounts: Account[]; periods: Period[]; nextPeriod: { startsOn: string; endsOn: string } }
interface Line { accountId: string; debitMinor: string; creditMinor: string }
interface Journal { id: string; memo: string; entryOn: string; lines: Line[] }
const base = '/accounting/entities'
const input = 'border border-line bg-surface rounded px-2 py-1 text-ink'

type Tab = 'periods' | 'journals' | 'documents' | 'chart' | 'tax-rates' | 'mappings' | 'reports'
const TABS: { value: Tab; label: string }[] = [
  { value: 'periods', label: 'Periods' },
  { value: 'journals', label: 'Journals' },
  { value: 'documents', label: 'Documents' },
  { value: 'chart', label: 'Chart of accounts' },
  { value: 'tax-rates', label: 'Tax rates' },
  { value: 'mappings', label: 'Posting mappings' },
  { value: 'reports', label: 'Reports' },
]

export default function AccountingPage({ route }: { route: Route }) {
  const entities = useLoad(() => get<{ entities: Entity[] }>(base), base)
  const tab: Tab = TABS.some((t) => t.value === route.tab) ? (route.tab as Tab) : 'periods'
  const entity = entities.data?.entities.find((e) => e.id === route.id) ?? entities.data?.entities[0]
  return (
    <>
      <PageHeader
        title="Accounting"
        subtitle="Periods, journals, documents, the chart of accounts, tax rates, posting mappings and reports. Amounts are in PHP."
        actions={
          entities.data && entities.data.entities.length > 1 && entity ? (
            <Label label="Legal entity">
              <Select value={entity.id} onChange={(e) => navigate({ ...route, id: e.target.value })}>
                {entities.data.entities.map((e) => <option key={e.id} value={e.id}>{e.name}{e.isSample ? ' (sample)' : ''}</option>)}
              </Select>
            </Label>
          ) : null
        }
      >
        {entity ? (
          <p className="mt-1 flex items-center gap-2 text-[13px] text-muted">
            {entity.name} · {entity.currency} {entity.isSample ? <SampleBadge /> : null}
          </p>
        ) : null}
      </PageHeader>
      {entities.state === 'loading' ? <Loading label="Loading accounting" /> : null}
      {entities.state === 'error' ? <ErrorState message={entities.error} onRetry={entities.reload} /> : null}
      {entities.state === 'ready' && !entity ? <EmptyState title="No legal entities set up yet" /> : null}
      {entity ? (
        <>
          <div className="mb-5">
            <SectionNav
              label="Accounting sections"
              items={TABS.map(({ value, label }) => ({ key: value, label, current: value === tab, href: routeHref({ page: 'accounting', id: entity.id, ...(value === 'periods' ? {} : { tab: value }) }) }))}
            />
          </div>
          <Ledger key={entity.id} entity={entity} tab={tab} />
        </>
      ) : null}
    </>
  )
}

function Ledger({ entity, tab }: { entity: Entity; tab: Tab }) {
  const path = base + '/' + entity.id
  const caps = useAuthStore((s) => s.me?.caps)
  const setup = useLoad(() => get<Setup>(path + '/setup'), path)
  if (tab === 'chart') return <ChartConfig path={path} editable={Boolean(caps?.accountingConfig)} sample={entity.isSample} />
  if (tab === 'tax-rates') return <TaxRateConfig path={path} editable={Boolean(caps?.accountingConfig)} sample={entity.isSample} />
  if (tab === 'mappings') return <MappingConfig path={path} editable={Boolean(caps?.accountingConfig)} sample={entity.isSample} />
  if (tab === 'reports') return <Reports path={path} sample={entity.isSample} accounts={setup.data?.accounts ?? []} />
  if (setup.state === 'loading') return <Loading label="Loading periods and accounts" />
  if (setup.state === 'error') return <ErrorState message={setup.error} onRetry={setup.reload} />
  if (tab === 'journals') {
    return (
      <Card>
        <Journals path={path} accounts={setup.data.accounts} canPost={Boolean(caps?.journalPost)} canReverse={Boolean(caps?.accountingClose)} />
      </Card>
    )
  }
  if (tab === 'documents') return <Documents path={path} sample={entity.isSample} accounts={setup.data.accounts} />
  return <Periods path={path} setup={setup.data} canManage={Boolean(caps?.accountingClose)} reload={setup.reload} />
}

function Periods({ path, setup, canManage, reload }: { path: string; setup: Setup; canManage: boolean; reload: () => void }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (call: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setMessage('')
    try {
      await call()
      setMessage(done)
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
      reload()
    }
  }
  const next = setup.nextPeriod
  return (
    <Card>
      <CardHeader
        title="Accounting periods"
        actions={
          canManage ? (
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void run(() => post(path + '/periods', { startsOn: next.startsOn }), 'Period added.')}>
              Add {next.startsOn} to {next.endsOn}
            </Button>
          ) : null
        }
      />
      <p className="mb-3 text-[13px] text-muted">Journals post only into open periods. A closed period stays closed.</p>
      {setup.periods.length === 0 ? (
        <EmptyState title="No periods yet">{canManage ? 'Add the first period to start posting.' : 'A finance approver adds them.'}</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="dt min-w-[420px]">
            <thead>
              <tr>
                <th scope="col">Starts</th>
                <th scope="col">Ends</th>
                <th scope="col">Status</th>
                {canManage ? <th scope="col" className="r">Close</th> : null}
              </tr>
            </thead>
            <tbody>
              {setup.periods.map((p) => (
                <tr key={p.id}>
                  <td className="num">{p.startsOn}</td>
                  <td className="num">{p.endsOn}</td>
                  <td>{p.closedAt ? <Pill tone="neutral">Closed</Pill> : <Pill tone="good">Open</Pill>}</td>
                  {canManage ? (
                    <td className="r">
                      {p.closedAt ? null : (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            if (!window.confirm('Close this period? Nothing more can be posted into it.')) return
                            void run(() => post(path + '/periods/' + p.id + '/close', { version: p.version }), 'Period closed.')
                          }}
                        >
                          Close period
                        </Button>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p role="status" className="mt-3 text-[13px] text-muted">{message}</p>
    </Card>
  )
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
    } catch (e) { setMessage(e instanceof ApiError ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const fields = <><label>Posting date <input className={input} required type="date" name="date" /></label> <label>Memo <input className={input} required maxLength={500} name="memo" /></label></>
  return <div className="space-y-4">
    <form onSubmit={e => void submit(e, 'find')}><label>Journal ID <input required name="id" className={input} /></label> <Button disabled={busy} type="submit">Find journal</Button></form>
    {journal && <article><h2>{journal.memo}</h2><p>{journal.entryOn} · {journal.id}</p><table className="dt"><caption className="sr-only">Journal lines</caption><thead><tr><th scope="col">Account</th><th scope="col" className="r">Debit</th><th scope="col" className="r">Credit</th></tr></thead><tbody>{journal.lines.map((l, i) => <tr key={i}><td>{accounts.find(a => a.id === l.accountId)?.name ?? l.accountId}</td><td className="r">{l.debitMinor === '0' ? '-' : <Money minor={l.debitMinor} />}</td><td className="r">{l.creditMinor === '0' ? '-' : <Money minor={l.creditMinor} />}</td></tr>)}</tbody></table>
    {canReverse && <form onSubmit={e => void submit(e, 'reverse')}>{fields} <Button disabled={busy} type="submit">Post reversal</Button></form>}</article>}
    {canPost && <form className="space-y-2" onSubmit={e => void submit(e, 'post')}><h2>Manual journal</h2>{fields}
      {Array.from({ length: count }, (_, i) => <fieldset key={i} className="flex flex-wrap gap-2"><legend>Line {i + 1}</legend><label>Account <select required className={input} name={'account' + i}><option value="">Select account</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></label>
        {['debit', 'credit'].map(side => <label key={side} className="capitalize">{side} (centavos) <input className={input} size={10} inputMode="numeric" pattern="0|[1-9][0-9]*" name={side + i} /></label>)}</fieldset>)}
      <Button disabled={count >= 100} onClick={() => setCount(count + 1)}>Add line</Button> <Button disabled={count <= 2} onClick={() => setCount(count - 1)}>Remove last line</Button> <Button disabled={busy} type="submit" variant="primary">Post journal</Button></form>}
    <p role="status">{message}</p></div>
}
