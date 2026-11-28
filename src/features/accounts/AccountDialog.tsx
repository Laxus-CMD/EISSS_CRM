import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { useMe } from '@/store/useAuthStore'
import { accountsApi, kindLabel, type Account, type AccountFields } from './api'

type Kind = 'customer' | 'supplier' | 'both'
const kindOf = (a: Pick<Account, 'isCustomer' | 'isSupplier'>): Kind => (a.isCustomer && a.isSupplier ? 'both' : a.isSupplier ? 'supplier' : 'customer')

function Err({ id, text }: { id: string; text?: string }) {
  return text ? (
    <span id={id} className="text-xs font-normal text-bad">
      {text}
    </span>
  ) : null
}

/**
 * Add or edit an account. Edits send the version they started from. Fields the person cannot
 * change are shown but locked; the API refuses them anyway.
 */
/** Only the fields that differ from the saved account, so a save never rewrites what was not touched. */
function changed(base: Account, f: AccountFields): Partial<AccountFields> {
  const out: Partial<AccountFields> = {}
  if (f.name !== base.name) out.name = f.name
  if (f.isCustomer !== base.isCustomer || f.isSupplier !== base.isSupplier) Object.assign(out, { isCustomer: f.isCustomer, isSupplier: f.isSupplier })
  for (const k of ['phone', 'email', 'website', 'notes'] as const) if ((f[k] ?? '') !== (base[k] ?? '')) out[k] = f[k]
  return out
}

export function AccountDialog({
  account,
  onClose,
  onSaved,
  forceKind,
}: {
  account?: Account
  onClose: () => void
  onSaved: (a: Account) => void
  /** Operations adds suppliers only, so a new account is a supplier and the type is hidden. On edit the type is shown, unless the person can manage the account only as a supplier. */
  forceKind?: 'supplier'
}) {
  const me = useMe()
  const editing = Boolean(account)
  const canEdit = !account || account.canManage
  const hideKind = Boolean(forceKind) && (!account || !account.canEdit)
  const canReassign = account ? account.canReassign : (me?.caps.accountsWrite ?? 'none') === 'team' || me?.caps.accountsWrite === 'all'
  const owners = useLoad(() => (canReassign ? accountsApi.owners(forceKind ? 'supplier' : 'sales') : Promise.resolve({ owners: [] })), `owners:${canReassign}:${forceKind ?? ''}`)

  const [base, setBase] = useState<Account | undefined>(account)
  const [name, setName] = useState(account?.name ?? '')
  const [kind, setKind] = useState<Kind>(account ? kindOf(account) : (forceKind ?? 'customer'))
  const [ownerId, setOwnerId] = useState(account?.owner.id ?? me?.user.id ?? '')
  const [phone, setPhone] = useState(account?.phone ?? '')
  const [email, setEmail] = useState(account?.email ?? '')
  const [website, setWebsite] = useState(account?.website ?? '')
  const [notes, setNotes] = useState(account?.notes ?? '')
  const save = useVersionedSave<Account>(`account:${account?.id ?? 'new'}`, account ? `Account ${account.name}` : 'New account')

  const fields = (): AccountFields => ({
    name,
    isCustomer: kind !== 'supplier',
    isSupplier: kind !== 'customer',
    phone,
    email,
    website,
    notes,
  })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    let result: Account | null
    if (!base) {
      result = await save.run(async () => (await accountsApi.create({ ...fields(), ...(canReassign && ownerId ? { ownerId } : {}) })).account)
    } else {
      const body: Partial<AccountFields> = canEdit ? changed(base, fields()) : {}
      if (canReassign && ownerId && ownerId !== base.owner.id) body.ownerId = ownerId
      if (Object.keys(body).length === 0) return onClose()
      // After a conflict the base moves to the newer version, so saving again goes over it on purpose.
      result = await save.run(async () => (await accountsApi.update(base.id, base.version, body)).account, setBase)
    }
    if (result) onSaved(result)
  }

  const ownerOptions = owners.state === 'ready' ? owners.data.owners : []
  const currentOwnerMissing = account && !ownerOptions.some((o) => o.id === account.owner.id)

  return (
    <Dialog title={editing ? `Edit ${account!.name}` : forceKind ? 'Add supplier' : 'Add account'} onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Name', theirs: save.conflict.theirs.name, mine: name },
              { label: 'Type', theirs: kindLabel(save.conflict.theirs), mine: kindLabel(fields()) },
              { label: 'Owner', theirs: save.conflict.theirs.owner.name, mine: ownerOptions.find((o) => o.id === ownerId)?.name ?? base?.owner.name ?? '' },
              { label: 'Phone', theirs: save.conflict.theirs.phone ?? '', mine: phone },
              { label: 'Email', theirs: save.conflict.theirs.email ?? '', mine: email },
              { label: 'Website', theirs: save.conflict.theirs.website ?? '', mine: website },
              { label: 'Notes', theirs: save.conflict.theirs.notes ?? '', mine: notes },
              { label: 'Archived', theirs: save.conflict.theirs.archivedAt ? 'Yes' : 'No', mine: base?.archivedAt ? 'Yes' : 'No' },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        {!canEdit ? <p className="text-[13px] text-muted">You can change the owner of this account. Other details belong to its sales team.</p> : null}

        <fieldset disabled={!canEdit} className="m-0 flex flex-col gap-4 border-0 p-0">
          <Label label="Company name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required aria-invalid={fieldError(save.error, 'name') ? true : undefined} aria-describedby="acc-name-err" />
            <Err id="acc-name-err" text={fieldError(save.error, 'name')} />
          </Label>
          {hideKind ? null : (
          <Label label="Type">
            <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="customer">Customer</option>
              <option value="supplier">Supplier</option>
              <option value="both">Customer and supplier</option>
            </Select>
            <Err id="acc-kind-err" text={fieldError(save.error, 'isCustomer')} />
          </Label>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Label label="Phone">
              <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={fieldError(save.error, 'phone') ? true : undefined} />
              <Err id="acc-phone-err" text={fieldError(save.error, 'phone')} />
            </Label>
            <Label label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={fieldError(save.error, 'email') ? true : undefined} />
              <Err id="acc-email-err" text={fieldError(save.error, 'email')} />
            </Label>
            <Label label="Website">
              <Input type="url" placeholder="https://" value={website} onChange={(e) => setWebsite(e.target.value)} aria-invalid={fieldError(save.error, 'website') ? true : undefined} />
              <Err id="acc-web-err" text={fieldError(save.error, 'website')} />
            </Label>
          </div>
          <Label label="Notes">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            <Err id="acc-notes-err" text={fieldError(save.error, 'notes')} />
          </Label>
        </fieldset>

        {canReassign ? (
          <Label label="Owner">
            <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} disabled={owners.state !== 'ready'}>
              {currentOwnerMissing ? <option value={account!.owner.id}>{account!.owner.name} (current)</option> : null}
              {ownerOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
            {owners.state === 'error' ? <span className="text-xs text-bad">Could not load who can own accounts: {owners.error}</span> : null}
            <Err id="acc-owner-err" text={fieldError(save.error, 'ownerId')} />
          </Label>
        ) : account ? (
          <p className="text-[13px] text-muted">Owner: {account.owner.name}</p>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy}>
            {save.busy ? 'Saving…' : editing ? 'Save changes' : forceKind ? 'Add supplier' : 'Add account'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
