import { formatPeso, parsePeso, pesoInput } from '@shared/money'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/Field'
import { useDebounced } from '@/lib/useDebounced'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { projectsApi, type Project, type ProjectFields, type ProjectStatus } from './api'
import { PROJECT_LABELS } from './projectLabels'

function Err({ text }: { text?: string }) {
  return text ? <span className="text-xs font-normal text-bad">{text}</span> : null
}

/** Add or edit a project. The budget is optional: empty means no budget set, which is not zero. */
export function ProjectDialog({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved: (p: Project) => void }) {
  const [base, setBase] = useState<Project | undefined>(project)
  const [code, setCode] = useState(project?.code ?? '')
  const [name, setName] = useState(project?.name ?? '')
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'active')
  const [account, setAccount] = useState<{ id: string; name: string } | null>(project?.account ? { id: project.account.id, name: project.account.name ?? 'Account' } : null)
  const [search, setSearch] = useState('')
  const [startsOn, setStartsOn] = useState(project?.startsOn ?? '')
  const [endsOn, setEndsOn] = useState(project?.endsOn ?? '')
  const [budget, setBudget] = useState(pesoInput(project?.budgetMinor ?? null))
  const [memo, setMemo] = useState(project?.memo ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const save = useVersionedSave<Project>(`project:${project?.id ?? 'new'}`, project ? `Project ${project.code}` : 'New project')

  const debounced = useDebounced(search)
  const accounts = useLoad(() => projectsApi.accounts(debounced), `project-accounts:${debounced}`)
  // The last loaded accounts stay in the list while a new search loads.
  const [options, setOptions] = useState<{ id: string; name: string }[]>([])
  if (accounts.state === 'ready' && accounts.data.accounts !== options) setOptions(accounts.data.accounts)
  const pickedMissing = account && !options.some((a) => a.id === account.id)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const b = parsePeso(budget)
    const problems: Record<string, string> = {}
    if (!b.ok) problems.budget = b.error
    if (startsOn && endsOn && endsOn < startsOn) problems.endsOn = 'The end date cannot be before the start date.'
    setLocal(problems)
    if (!b.ok || Object.keys(problems).length) return
    const fields: ProjectFields = {
      code,
      name,
      accountId: account?.id ?? null,
      status,
      startsOn: startsOn || null,
      endsOn: endsOn || null,
      budgetMinor: b.minor,
      memo: memo.trim() === '' ? null : memo,
    }
    const result = base
      ? await save.run(async () => (await projectsApi.update(base.id, base.version, fields)).project, setBase)
      : await save.run(async () => (await projectsApi.create(fields)).project)
    if (result) onSaved(result)
  }

  const theirs = save.conflict?.theirs
  const err = (field: string) => fieldError(save.error, field)

  return (
    <Dialog title={project ? `Edit project ${project.code}` : 'New project'} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        {theirs ? (
          <ConflictNote
            message={save.conflict!.message}
            fields={[
              { label: 'Code', theirs: theirs.code, mine: code },
              { label: 'Name', theirs: theirs.name, mine: name },
              { label: 'Status', theirs: PROJECT_LABELS[theirs.status], mine: PROJECT_LABELS[status] },
              { label: 'Budget', theirs: theirs.budgetMinor === null ? 'No budget set' : formatPeso(theirs.budgetMinor), mine: budget === '' ? 'No budget set' : budget },
              { label: 'Starts on', theirs: theirs.startsOn ?? '', mine: startsOn },
              { label: 'Ends on', theirs: theirs.endsOn ?? '', mine: endsOn },
              { label: 'Memo', theirs: theirs.memo ?? '', mine: memo.trim() },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label label="Code">
            <Input value={code} onChange={(e) => setCode(e.target.value)} required maxLength={40} aria-invalid={err('code') ? true : undefined} />
            <Err text={err('code')} />
          </Label>
          <Label label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} aria-invalid={err('name') ? true : undefined} />
            <Err text={err('name')} />
          </Label>
          <Label label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
              {(Object.keys(PROJECT_LABELS) as ProjectStatus[]).map((s) => (
                <option key={s} value={s}>
                  {PROJECT_LABELS[s]}
                </option>
              ))}
            </Select>
            <span className="text-xs font-normal text-muted">Only an active project takes new purchase orders and tags.</span>
          </Label>
          <Label label="Budget (PHP, optional)">
            <Input inputMode="decimal" placeholder="150,000.00" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={local.budget || err('budgetMinor') ? true : undefined} />
            <Err text={local.budget ?? err('budgetMinor')} />
          </Label>
          <Label label="Search accounts (optional)">
            <Input value={search} placeholder="Type part of a name" onChange={(e) => setSearch(e.target.value)} />
          </Label>
          <Label label="Account">
            <Select value={account?.id ?? ''} onChange={(e) => setAccount(options.find((a) => a.id === e.target.value) ?? null)} aria-invalid={err('accountId') ? true : undefined}>
              <option value="">No account</option>
              {pickedMissing ? <option value={account.id}>{account.name}</option> : null}
              {options.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
            <Err text={err('accountId')} />
          </Label>
          <Label label="Starts on (optional)">
            <Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </Label>
          <Label label="Ends on (optional)">
            <Input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} aria-invalid={local.endsOn || err('endsOn') ? true : undefined} />
            <Err text={local.endsOn ?? err('endsOn')} />
          </Label>
        </div>
        <Label label="Memo">
          <Textarea value={memo} maxLength={2000} onChange={(e) => setMemo(e.target.value)} />
        </Label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={save.busy}>
            {save.busy ? 'Saving…' : project ? 'Save changes' : 'Add project'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
