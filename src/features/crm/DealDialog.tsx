import { formatPeso, parsePeso, pesoInput } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { accountsApi } from '@/features/accounts/api'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { crmApi, type Deal, type Stage } from './api'

/** Add or edit a deal. Amounts are typed in pesos and sent as whole centavos. */
export function DealDialog({
  deal,
  accountId,
  stages,
  onClose,
  onSaved,
}: {
  deal?: Deal
  /** For a new deal from Customer 360: the account is fixed. */
  accountId?: string
  stages: Stage[]
  onClose: () => void
  onSaved: (d: Deal) => void
}) {
  const accounts = useLoad(() => (deal || accountId ? Promise.resolve({ accounts: [], total: 0 }) : accountsApi.list({})), `deal-accounts:${Boolean(deal || accountId)}`)
  const [base, setBase] = useState(deal)
  const [name, setName] = useState(deal?.name ?? '')
  const [account, setAccount] = useState(deal?.account.id ?? accountId ?? '')
  const [stageId, setStageId] = useState(deal?.stage.id ?? stages.find((s) => s.kind === 'open')?.id ?? '')
  const [amount, setAmount] = useState(pesoInput(deal?.amountMinor ?? null))
  const [closeOn, setCloseOn] = useState(deal?.expectedCloseOn ?? '')
  const [lostReason, setLostReason] = useState(deal?.lostReason ?? '')
  const [amountError, setAmountError] = useState<string | null>(null)
  const save = useVersionedSave<Deal>(`deal:${deal?.id ?? 'new'}`, deal ? `Deal ${deal.name}` : 'New deal')
  const readOnly = deal ? !deal.canEdit : false
  const stage = stages.find((s) => s.id === stageId)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const money = parsePeso(amount)
    if (!money.ok) {
      setAmountError(money.error)
      return
    }
    setAmountError(null)
    const body = { name, stageId, amountMinor: money.minor, expectedCloseOn: closeOn || null, lostReason: stage?.kind === 'lost' ? lostReason || null : null }
    const result = base
      ? await save.run(async () => (await crmApi.updateDeal(base.id, base.version, body)).deal, setBase)
      : await save.run(async () => (await crmApi.createDeal({ ...body, accountId: account })).deal)
    if (result) onSaved(result)
  }

  return (
    <Dialog title={deal ? deal.name : 'Add deal'} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Name', theirs: save.conflict.theirs.name, mine: name },
              { label: 'Stage', theirs: save.conflict.theirs.stage.name, mine: stage?.name ?? '' },
              { label: 'Amount', theirs: save.conflict.theirs.amountMinor === null ? '' : formatPeso(save.conflict.theirs.amountMinor), mine: amount },
              { label: 'Expected close', theirs: save.conflict.theirs.expectedCloseOn ?? '', mine: closeOn },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <fieldset disabled={readOnly} className="m-0 flex flex-col gap-4 border-0 p-0">
          <Label label="Deal name">
            <Input value={name} onChange={(e) => setName(e.target.value)} aria-invalid={fieldError(save.error, 'name') ? true : undefined} />
            {fieldError(save.error, 'name') ? <span className="text-xs font-normal text-bad">{fieldError(save.error, 'name')}</span> : null}
          </Label>
          {!deal && !accountId ? (
            <Label label="Account">
              <Select value={account} onChange={(e) => setAccount(e.target.value)} disabled={accounts.state !== 'ready'}>
                <option value="">Pick an account</option>
                {(accounts.data?.accounts ?? []).filter((a) => a.canEdit).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
              {fieldError(save.error, 'accountId') ? <span className="text-xs font-normal text-bad">{fieldError(save.error, 'accountId')}</span> : null}
            </Label>
          ) : deal ? (
            <p className="text-[13px] text-muted">Account: {deal.account.name}</p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Label label="Stage">
              <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Label>
            <Label label="Amount in pesos (optional)">
              <Input inputMode="decimal" placeholder="e.g. 125,000.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={amountError ? true : undefined} />
              {amountError ?? fieldError(save.error, 'amountMinor') ? <span className="text-xs font-normal text-bad">{amountError ?? fieldError(save.error, 'amountMinor')}</span> : null}
              <span className="text-xs font-normal text-faint">Leave empty if you do not know yet. Empty is not zero.</span>
            </Label>
            <Label label="Expected close (optional)">
              <Input type="date" value={closeOn} onChange={(e) => setCloseOn(e.target.value)} />
            </Label>
            {stage?.kind === 'lost' ? (
              <Label label="Why it was lost (optional)">
                <Input value={lostReason} onChange={(e) => setLostReason(e.target.value)} />
              </Label>
            ) : null}
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {readOnly ? null : (
            <Button type="submit" variant="primary" disabled={save.busy || !name.trim() || (!deal && !account)}>
              {save.busy ? 'Saving…' : deal ? 'Save changes' : 'Add deal'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}
