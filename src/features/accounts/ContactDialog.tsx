import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label } from '@/components/ui/Field'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { contactsApi, type Contact } from './api'

/** Add or edit a contact on one account. */
export function ContactDialog({
  accountId,
  contact,
  onClose,
  onSaved,
}: {
  accountId: string
  contact?: Contact
  onClose: () => void
  onSaved: (c: Contact) => void
}) {
  const [base, setBase] = useState(contact)
  const [fullName, setFullName] = useState(contact?.fullName ?? '')
  const [jobTitle, setJobTitle] = useState(contact?.jobTitle ?? '')
  const [email, setEmail] = useState(contact?.email ?? '')
  const [phone, setPhone] = useState(contact?.phone ?? '')
  const save = useVersionedSave<Contact>(`contact:${contact?.id ?? 'new'}`, contact ? `Contact ${contact.fullName}` : 'New contact')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const body = { fullName, jobTitle, email, phone }
    const result = base
      ? await save.run(async () => (await contactsApi.update(base.id, base.version, body)).contact, setBase)
      : await save.run(async () => (await contactsApi.create({ ...body, accountId })).contact)
    if (result) onSaved(result)
  }

  const err = (name: string) => fieldError(save.error, name)

  return (
    <Dialog title={contact ? `Edit ${contact.fullName}` : 'Add contact'} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Name', theirs: save.conflict.theirs.fullName, mine: fullName },
              { label: 'Job title', theirs: save.conflict.theirs.jobTitle ?? '', mine: jobTitle },
              { label: 'Email', theirs: save.conflict.theirs.email ?? '', mine: email },
              { label: 'Phone', theirs: save.conflict.theirs.phone ?? '', mine: phone },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <Label label="Full name">
          <Input value={fullName} onChange={(e) => setFullName(e.target.value)} aria-invalid={err('fullName') ? true : undefined} />
          {err('fullName') ? <span className="text-xs font-normal text-bad">{err('fullName')}</span> : null}
        </Label>
        <Label label="Job title">
          <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          {err('jobTitle') ? <span className="text-xs font-normal text-bad">{err('jobTitle')}</span> : null}
        </Label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={err('email') ? true : undefined} />
            {err('email') ? <span className="text-xs font-normal text-bad">{err('email')}</span> : null}
          </Label>
          <Label label="Phone">
            <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={err('phone') ? true : undefined} />
            {err('phone') ? <span className="text-xs font-normal text-bad">{err('phone')}</span> : null}
          </Label>
        </div>
        {err('accountId') ? <p className="text-xs text-bad">{err('accountId')}</p> : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy}>
            {save.busy ? 'Saving…' : contact ? 'Save changes' : 'Add contact'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
