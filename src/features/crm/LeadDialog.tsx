import { parsePeso } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { accountsApi } from '@/features/accounts/api'
import { pursuitsApi } from '@/features/pursuits/api'
import { ApiError, get } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { useSaveStore } from '@/store/useSaveStore'
import { crmApi, type Lead, type LeadFields } from './api'

/** Add or edit a lead. Converted leads only open read-only. */
export function LeadDialog({ lead, onClose, onSaved }: { lead?: Lead; onClose: () => void; onSaved: (l: Lead) => void }) {
  const [base, setBase] = useState(lead)
  const [f, setF] = useState({
    fullName: lead?.fullName ?? '',
    companyName: lead?.companyName ?? '',
    jobTitle: lead?.jobTitle ?? '',
    email: lead?.email ?? '',
    phone: lead?.phone ?? '',
    source: lead?.source ?? '',
    notes: lead?.notes ?? '',
    status: (lead?.status === 'converted' ? 'working' : (lead?.status ?? 'new')) as LeadFields['status'],
    disqualifyReason: lead?.disqualifyReason ?? '',
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const save = useVersionedSave<Lead>(`lead:${lead?.id ?? 'new'}`, lead ? `Lead ${lead.fullName}` : 'New lead')
  const readOnly = lead ? !lead.canEdit : false
  const err = (n: string) => fieldError(save.error, n)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const result = base
      ? await save.run(async () => (await crmApi.updateLead(base.id, base.version, f)).lead, setBase)
      : await save.run(async () => (await crmApi.createLead(f)).lead)
    if (result) onSaved(result)
  }

  const field = (k: keyof typeof f, label: string, type = 'text') => (
    <Label label={label}>
      <Input type={type} value={f[k]} onChange={set(k)} aria-invalid={err(k) ? true : undefined} />
      {err(k) ? <span className="text-xs font-normal text-bad">{err(k)}</span> : null}
    </Label>
  )

  return (
    <Dialog title={lead ? lead.fullName : 'Add lead'} onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Name', theirs: save.conflict.theirs.fullName, mine: f.fullName },
              { label: 'Company', theirs: save.conflict.theirs.companyName ?? '', mine: f.companyName },
              { label: 'Email', theirs: save.conflict.theirs.email ?? '', mine: f.email },
              { label: 'Phone', theirs: save.conflict.theirs.phone ?? '', mine: f.phone },
              { label: 'Status', theirs: save.conflict.theirs.status, mine: f.status },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <fieldset disabled={readOnly} className="m-0 grid gap-4 border-0 p-0 sm:grid-cols-2">
          {field('fullName', 'Full name')}
          {field('companyName', 'Company')}
          {field('jobTitle', 'Job title')}
          {field('source', 'Source (like a referral or an event)')}
          {field('email', 'Email', 'email')}
          {field('phone', 'Phone', 'tel')}
          <Label label="Status">
            <Select value={f.status} onChange={set('status')}>
              <option value="new">New</option>
              <option value="working">Working</option>
              <option value="disqualified">Disqualified</option>
            </Select>
          </Label>
          {f.status === 'disqualified' ? field('disqualifyReason', 'Why (optional)') : <span />}
          <Label label="Notes" className="sm:col-span-2">
            <Textarea value={f.notes} onChange={set('notes')} />
          </Label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {readOnly ? null : (
            <Button type="submit" variant="primary" disabled={save.busy || !f.fullName.trim()}>
              {save.busy ? 'Saving…' : lead ? 'Save changes' : 'Add lead'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

/** Turns a lead into an account, a contact and optionally a deal, all in one save. */
export function ConvertDialog({ lead, onClose, onDone }: { lead: Lead; onClose: () => void; onDone: (accountId: string, dealId: string | null) => void }) {
  const stages = useLoad(() => crmApi.stages(), 'stages')
  const accounts = useLoad(() => accountsApi.list({}), 'convert-accounts')
  // One id for this attempt: a double click or a retry after a lost reply is answered with the first result.
  const [requestId] = useState(() => crypto.randomUUID())
  const regions = useLoad(() => pursuitsApi.regions(), 'convert-regions')
  const [regionId, setRegionId] = useState('')
  const [contactChoice, setContactChoice] = useState<'new' | 'none' | string>('new')
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [name, setName] = useState(lead.companyName ?? lead.fullName)
  const [accountId, setAccountId] = useState('')
  const [withDeal, setWithDeal] = useState(false)
  const [dealName, setDealName] = useState(lead.companyName ? `${lead.companyName} first deal` : 'First deal')
  const [stageId, setStageId] = useState('')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const track = useSaveStore((s) => s.track)
  const openStages = stages.data?.stages.filter((s) => s.kind === 'open') ?? []
  const contacts = useLoad(
    () => (mode === 'existing' && accountId ? get<{ contacts: { id: string; fullName: string }[] }>(`/contacts?account=${accountId}`) : Promise.resolve({ contacts: [] })),
    `convert-contacts-${mode}-${accountId}`,
  )
  const existingContacts = contacts.state === 'ready' ? contacts.data.contacts : []
  const chosenContact = existingContacts.some((c) => c.id === contactChoice) ? contactChoice : contactChoice === 'none' ? 'none' : 'new'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const money = parsePeso(amount)
    if (withDeal && !money.ok) return setError(money.error)
    setBusy(true)
    setError(null)
    try {
      const res = await track(`lead:${lead.id}`, `Convert ${lead.fullName}`, () =>
        crmApi.convertLead(lead.id, {
          version: lead.version,
          account: mode === 'new' ? { mode, name, isCustomer: true, isSupplier: false } : { mode, accountId },
          createContact: chosenContact === 'new',
          contactId: chosenContact !== 'new' && chosenContact !== 'none' ? chosenContact : null,
          regionId: mode === 'new' && regionId ? regionId : null,
          requestId,
          deal: withDeal ? { name: dealName, stageId: stageId || openStages[0]!.id, amountMinor: money.ok ? money.minor : null, expectedCloseOn: null } : null,
        }),
      )
      onDone(res.accountId, res.dealId)
    } catch (err) {
      setError(err instanceof ApiError ? (Object.values(err.fields)[0] ?? err.message) : 'Could not convert.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={`Convert ${lead.fullName}`} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">Everything below is saved together, or nothing is. The account goes to {lead.owner.name}, who owns the lead.</p>
        {error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {error}
          </p>
        ) : null}
        <Label label="Account">
          <Select value={mode} onChange={(e) => setMode(e.target.value as 'new' | 'existing')}>
            <option value="new">Create a new account</option>
            <option value="existing">Add to an account I can edit</option>
          </Select>
        </Label>
        {mode === 'new' ? (
          <Label label="New account name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Label>
        ) : (
          <Label label="Existing account">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Pick an account</option>
              {(accounts.data?.accounts ?? []).filter((a) => a.canEdit).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Label>
        )}
        {mode === 'new' ? (
          <Label label="Region (gives the territory)">
            <Select value={regionId} onChange={(e) => setRegionId(e.target.value)}>
              <option value="">Not set yet</option>
              {(regions.data?.territories ?? []).map((t) => (
                <optgroup key={t.id} label={`${t.id} · ${t.name}${t.provisional ? ' (provisional)' : ''}`}>
                  {t.regions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Label>
        ) : null}
        <Label label="Contact">
          <Select value={chosenContact} onChange={(e) => setContactChoice(e.target.value)}>
            <option value="new">Add {lead.fullName} as a new contact</option>
            {existingContacts.map((c) => (
              <option key={c.id} value={c.id}>
                Use existing: {c.fullName}
              </option>
            ))}
            <option value="none">No contact</option>
          </Select>
        </Label>
        <label className="flex items-center gap-2 text-[13.5px]">
          <input type="checkbox" checked={withDeal} onChange={(e) => setWithDeal(e.target.checked)} className="accent-(--accent-primary)" />
          Start a deal
        </label>
        {withDeal ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Label label="Deal name">
              <Input value={dealName} onChange={(e) => setDealName(e.target.value)} />
            </Label>
            <Label label="Stage">
              <Select value={stageId || openStages[0]?.id || ''} onChange={(e) => setStageId(e.target.value)}>
                {openStages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Label>
            <Label label="Amount in pesos (optional)">
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Label>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || (mode === 'existing' && (!accountId || contacts.state === 'loading')) || (mode === 'new' && !name.trim())}>
            {busy ? 'Converting…' : 'Convert'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
