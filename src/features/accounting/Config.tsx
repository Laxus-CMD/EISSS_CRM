import { percentFromBasisPoints } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { get, post, put } from '@/lib/api'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { useLoad } from '@/lib/useLoad'

const CLASSIFICATIONS = ['asset', 'liability', 'equity', 'income', 'expense'] as const
export type Classification = (typeof CLASSIFICATIONS)[number]
export interface ChartAccount { id: string; code: string; name: string; classification: Classification | null; version: number; hasPostings: boolean }
export interface TaxRate { id: string; code: string; startsOn: string; basisPoints: number; version: number; inUse: boolean }

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The chart of accounts. Finance approvers edit it; an account with posted lines keeps its code and classification. */
export function ChartConfig({ path, editable, sample }: { path: string; editable: boolean; sample: boolean }) {
  const url = path + '/chart'
  const list = useLoad(() => get<{ rows: ChartAccount[] }>(url), url)
  const [editing, setEditing] = useState<ChartAccount | 'new' | null>(null)
  return (
    <Card>
      <CardHeader
        title="Chart of accounts"
        meta={sample ? <SampleBadge /> : undefined}
        actions={editable ? <Button size="sm" variant="primary" onClick={() => setEditing('new')}>Add account</Button> : null}
      />
      <p className="mb-3 text-[13px] text-muted">
        Codes and classifications are set by your accountant. An account with posted journal lines keeps its code and classification. Its name can still change.
      </p>
      {list.state === 'loading' ? <Loading label="Loading the chart of accounts" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.rows.length === 0 ? (
          <EmptyState title="No accounts yet">{editable ? 'Add the accounts your accountant gives you.' : 'A finance approver adds them.'}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="dt min-w-[520px]">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Name</th>
                  <th scope="col">Classification</th>
                  <th scope="col">Postings</th>
                  {editable ? <th scope="col" className="r">Edit</th> : null}
                </tr>
              </thead>
              <tbody>
                {list.data.rows.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono text-[12.5px]">{a.code}</td>
                    <td>{a.name}</td>
                    <td>{a.classification ? capital(a.classification) : <Pill tone="warn">Unclassified</Pill>}</td>
                    <td className="text-muted">{a.hasPostings ? 'Has posted lines' : 'None'}</td>
                    {editable ? (
                      <td className="r">
                        <Button size="sm" onClick={() => setEditing(a)} aria-label={`Edit account ${a.code}`}>Edit</Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      {editing ? (
        <AccountDialog url={url} account={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), list.reload())} />
      ) : null}
    </Card>
  )
}

function AccountDialog({ url, account, onClose, onSaved }: { url: string; account: ChartAccount | null; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(account?.code ?? '')
  const [name, setName] = useState(account?.name ?? '')
  const [classification, setClassification] = useState<string>(account?.classification ?? '')
  const [base, setBase] = useState(account)
  const save = useVersionedSave<ChartAccount>(`chart:${account?.id ?? 'new'}`, 'Account')
  const locked = Boolean(base?.hasPostings)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const body = { code, name, classification }
    const saved = await save.run(
      async () => (base ? await put<{ row: ChartAccount }>(`${url}/${base.id}`, { ...body, version: base.version }) : await post<{ row: ChartAccount }>(url, body)).row,
      setBase,
    )
    if (saved) onSaved()
  }
  return (
    <Dialog title={account ? `Edit account ${account.code}` : 'Add account'} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Code', theirs: save.conflict.theirs.code, mine: code },
              { label: 'Name', theirs: save.conflict.theirs.name, mine: name },
              { label: 'Classification', theirs: save.conflict.theirs.classification ?? '', mine: classification },
            ]}
          />
        ) : null}
        {locked ? <p className="text-[13px] text-muted">This account has posted journal lines, so its code and classification stay as they are.</p> : null}
        <Label label="Code">
          <Input required maxLength={40} value={code} disabled={locked} onChange={(e) => setCode(e.target.value)} />
        </Label>
        <Label label="Name">
          <Input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} />
        </Label>
        <Label label="Classification">
          <Select required value={classification} disabled={locked && Boolean(base?.classification)} onChange={(e) => setClassification(e.target.value)}>
            <option value="">Choose</option>
            {CLASSIFICATIONS.map((c) => <option key={c} value={c}>{capital(c)}</option>)}
          </Select>
        </Label>
        {save.error ? <p role="alert" className="text-[13px] text-bad">{fieldError(save.error, 'code') ?? save.error.message}</p> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy}>Save account</Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Tax rates are dated data. A rate that documents used is never edited: a change is a new row
 * with the date it starts. No real rates ship with the app.
 */
export function TaxRateConfig({ path, editable, sample }: { path: string; editable: boolean; sample: boolean }) {
  const url = path + '/tax-rates'
  const list = useLoad(() => get<{ rows: TaxRate[] }>(url), url)
  const [editing, setEditing] = useState<{ rate: TaxRate | null; code?: string } | null>(null)
  return (
    <Card>
      <CardHeader
        title="Tax rates"
        meta={sample ? <SampleBadge /> : undefined}
        actions={editable ? <Button size="sm" variant="primary" onClick={() => setEditing({ rate: null })}>Add rate</Button> : null}
      />
      <p className="mb-3 text-[13px] text-muted">
        Rates come from your accountant. Each row applies from its start date. A rate that documents used cannot be edited, so add a new row with the date the change starts.
        {sample ? ' Sample rates are synthetic and are not real tax rates.' : ''}
      </p>
      {list.state === 'loading' ? <Loading label="Loading tax rates" /> : null}
      {list.state === 'error' ? <ErrorState message={list.error} onRetry={list.reload} /> : null}
      {list.state === 'ready' ? (
        list.data.rows.length === 0 ? (
          <EmptyState title="No tax rates yet">{editable ? 'Add the rates your accountant confirms, with their start dates.' : 'A finance approver adds them.'}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="dt min-w-[520px]">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Starts on</th>
                  <th scope="col" className="r">Rate</th>
                  <th scope="col">Status</th>
                  {editable ? <th scope="col" className="r">Change</th> : null}
                </tr>
              </thead>
              <tbody>
                {list.data.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono text-[12.5px]">{r.code}</td>
                    <td className="num">{r.startsOn}</td>
                    <td className="r num">{percentFromBasisPoints(r.basisPoints)}</td>
                    <td>{r.inUse ? <Pill tone="neutral">Used on documents</Pill> : <span className="text-muted">Not used yet</span>}</td>
                    {editable ? (
                      <td className="r">
                        {r.inUse ? (
                          <Button size="sm" onClick={() => setEditing({ rate: null, code: r.code })} aria-label={`Add a new dated row for ${r.code}`}>Add dated change</Button>
                        ) : (
                          <Button size="sm" onClick={() => setEditing({ rate: r })} aria-label={`Edit rate ${r.code} from ${r.startsOn}`}>Edit</Button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      {editing ? (
        <TaxRateDialog url={url} rate={editing.rate} code={editing.code} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), list.reload())} />
      ) : null}
    </Card>
  )
}

function TaxRateDialog({ url, rate, code: newCode, onClose, onSaved }: { url: string; rate: TaxRate | null; code?: string; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(rate?.code ?? newCode ?? '')
  const [startsOn, setStartsOn] = useState(rate?.startsOn ?? '')
  const [basisPoints, setBasisPoints] = useState(rate ? String(rate.basisPoints) : '')
  const [base, setBase] = useState(rate)
  const save = useVersionedSave<TaxRate>(`tax:${rate?.id ?? 'new'}`, 'Tax rate')
  const points = /^\d{1,5}$/.test(basisPoints) && Number(basisPoints) <= 10000 ? Number(basisPoints) : null
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (points === null) return
    const body = { code, startsOn, basisPoints: points }
    const saved = await save.run(
      async () => (base ? await put<{ row: TaxRate }>(`${url}/${base.id}`, { ...body, version: base.version }) : await post<{ row: TaxRate }>(url, body)).row,
      setBase,
    )
    if (saved) onSaved()
  }
  return (
    <Dialog title={rate ? `Edit rate ${rate.code}` : 'Add tax rate'} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Code', theirs: save.conflict.theirs.code, mine: code },
              { label: 'Starts on', theirs: save.conflict.theirs.startsOn, mine: startsOn },
              { label: 'Basis points', theirs: String(save.conflict.theirs.basisPoints), mine: basisPoints },
            ]}
          />
        ) : null}
        <Label label="Code">
          <Input required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} />
        </Label>
        <Label label="Starts on">
          <Input required type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </Label>
        <Label label="Rate in basis points (100 is 1%)">
          <Input required inputMode="numeric" pattern="\d{1,5}" value={basisPoints} onChange={(e) => setBasisPoints(e.target.value)} />
        </Label>
        <p className="text-[13px] text-muted num">{points === null ? 'Enter whole basis points from 0 to 10000.' : `That is ${percentFromBasisPoints(points)}.`}</p>
        {save.error ? <p role="alert" className="text-[13px] text-bad">{save.error.message}</p> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy || points === null}>Save rate</Button>
        </div>
      </form>
    </Dialog>
  )
}
