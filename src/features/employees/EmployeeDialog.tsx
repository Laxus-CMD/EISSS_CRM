import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Pill, SampleBadge } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Input, Label, Select } from '@/components/ui/Field'
import { adminApi } from '@/features/admin/api'
import { useLoad } from '@/lib/useLoad'
import { fieldError, useVersionedSave } from '@/lib/useVersionedSave'
import { useCaps } from '@/store/useAuthStore'
import { employeesApi, type Employee, type EmployeeFields, type EmployeeStatus } from './api'

function Err({ text }: { text?: string }) {
  return text ? <span className="text-xs font-normal text-bad">{text}</span> : null
}

/**
 * One employee record. HR edits everything. Admins set the manager and which login belongs to the
 * person. Everyone else only reads. The API enforces the same split.
 */
export function EmployeeDialog({ employee, onClose, onSaved }: { employee?: Employee; onClose: () => void; onSaved: (e: Employee) => void }) {
  const caps = useCaps()
  const hr = Boolean(caps?.employeesWrite)
  const link = Boolean(caps?.employeesLink)
  const canManager = hr || link
  const creating = !employee
  const departments = useLoad(() => (hr ? employeesApi.departments() : Promise.resolve({ departments: [] })), `deps:${hr}`)
  const people = useLoad(() => (canManager ? employeesApi.list({ status: 'active', limit: 500 }) : Promise.resolve({ employees: [], total: 0 })), `people:${canManager}`)
  const users = useLoad(() => (link ? adminApi.users('') : Promise.resolve({ users: [], total: 0 })), `users:${link}`)

  const [base, setBase] = useState(employee)
  const [fullName, setFullName] = useState(employee?.fullName ?? '')
  const [workEmail, setWorkEmail] = useState(employee?.workEmail ?? '')
  const [jobTitle, setJobTitle] = useState(employee?.jobTitle ?? '')
  const [departmentId, setDepartmentId] = useState(employee?.department?.id ?? '')
  const [managerId, setManagerId] = useState(employee?.manager?.id ?? '')
  const [status, setStatus] = useState<EmployeeStatus>(employee?.status ?? 'active')
  const [userId, setUserId] = useState(employee?.user?.id ?? '')
  const save = useVersionedSave<Employee>(`employee:${employee?.id ?? 'new'}`, employee ? `Employee ${employee.fullName}` : 'New employee')

  const body = (): Partial<EmployeeFields> => {
    const out: Partial<EmployeeFields> = {}
    if (hr) Object.assign(out, { fullName, workEmail, jobTitle, departmentId: departmentId || null, status })
    if (canManager) out.managerId = managerId || null
    if (link) out.userId = userId || null
    return out
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const result = base
      ? await save.run(async () => (await employeesApi.update(base.id, base.version, body())).employee, setBase)
      : await save.run(async () => (await employeesApi.create({ fullName, workEmail, ...body() })).employee)
    if (result) onSaved(result)
  }

  const readOnly = !hr && !canManager
  const err = (n: string) => fieldError(save.error, n)
  const managers = people.state === 'ready' ? people.data.employees.filter((p) => p.id !== employee?.id) : []
  const linkedIds = new Set(people.state === 'ready' ? people.data.employees.map((p) => p.user?.id).filter(Boolean) : [])

  return (
    <Dialog title={creating ? 'Add employee' : employee!.fullName} onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {employee ? (
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <Pill tone={employee.status === 'active' ? 'good' : 'neutral'}>{employee.status === 'active' ? 'Active' : 'Inactive'}</Pill>
            {employee.isSample ? <SampleBadge /> : null}
            <span className="num">
              {employee.directReports === 1 ? '1 direct report' : `${employee.directReports} direct reports`} · Version {employee.version}
            </span>
          </div>
        ) : null}
        {save.conflict ? (
          <ConflictNote
            message={save.conflict.message}
            fields={[
              { label: 'Name', theirs: save.conflict.theirs.fullName, mine: fullName },
              { label: 'Work email', theirs: save.conflict.theirs.workEmail, mine: workEmail },
              { label: 'Job title', theirs: save.conflict.theirs.jobTitle ?? '', mine: jobTitle },
              { label: 'Department', theirs: save.conflict.theirs.department?.name ?? '', mine: departments.data?.departments.find((d) => d.id === departmentId)?.name ?? '' },
              { label: 'Manager', theirs: save.conflict.theirs.manager?.fullName ?? '', mine: managers.find((m) => m.id === managerId)?.fullName ?? '' },
              { label: 'Status', theirs: save.conflict.theirs.status, mine: status },
            ]}
          />
        ) : null}
        {save.error ? (
          <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
            {save.error.message}
          </p>
        ) : null}

        <fieldset disabled={!hr} className="m-0 flex flex-col gap-4 border-0 p-0">
          <div className="grid gap-4 sm:grid-cols-2">
            <Label label="Full name">
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} aria-invalid={err('fullName') ? true : undefined} />
              <Err text={err('fullName')} />
            </Label>
            <Label label="Work email">
              <Input type="email" value={workEmail} onChange={(e) => setWorkEmail(e.target.value)} aria-invalid={err('workEmail') ? true : undefined} />
              <Err text={err('workEmail')} />
            </Label>
            <Label label="Job title">
              <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
              <Err text={err('jobTitle')} />
            </Label>
            <Label label="Department">
              {hr ? (
                <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                  <option value="">No department</option>
                  {(departments.data?.departments ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input readOnly value={employee?.department?.name ?? 'No department'} />
              )}
              <Err text={err('departmentId')} />
            </Label>
            <Label label="Status">
              <Select value={status} onChange={(e) => setStatus(e.target.value as EmployeeStatus)}>
                <option value="active">Active</option>
                <option value="inactive">Inactive (left the company)</option>
              </Select>
            </Label>
          </div>
        </fieldset>

        <Label label="Manager">
          {canManager ? (
            <Select value={managerId} onChange={(e) => setManagerId(e.target.value)} disabled={people.state !== 'ready'}>
              <option value="">No manager</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName}
                  {m.jobTitle ? `, ${m.jobTitle}` : ''}
                </option>
              ))}
            </Select>
          ) : (
            <Input readOnly value={employee?.manager?.fullName ?? 'No manager'} />
          )}
          <Err text={err('managerId')} />
        </Label>

        {link ? (
          <Label label="Login (who signs in as this person)">
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} disabled={users.state !== 'ready'}>
              <option value="">No login</option>
              {(users.data?.users ?? [])
                .filter((u) => u.id === userId || !linkedIds.has(u.id))
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email}){u.isActive ? '' : ', access off'}
                  </option>
                ))}
            </Select>
            <Err text={err('userId')} />
          </Label>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {readOnly ? null : (
            <Button type="submit" variant="primary" disabled={save.busy || (creating && !hr)}>
              {save.busy ? 'Saving…' : creating ? 'Add employee' : 'Save changes'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  )
}
