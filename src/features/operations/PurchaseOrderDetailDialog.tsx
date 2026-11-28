import { formatMinorText, formatPeso } from '@shared/money'
import { formatMilli } from '@shared/quantity'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { SampleBadge } from '@/components/ui/Chip'
import { ConflictNote } from '@/components/ui/ConflictNote'
import { Dialog } from '@/components/ui/Dialog'
import { Label, Textarea } from '@/components/ui/Field'
import { ErrorState, Loading } from '@/components/ui/States'
import { useLoad } from '@/lib/useLoad'
import { useVersionedSave } from '@/lib/useVersionedSave'
import { useCaps } from '@/store/useAuthStore'
import { posApi, type PoMove, type PurchaseOrder } from './api'
import { PO_LABELS } from './poLabels'
import { PoStatusPill, ReceivingPill } from './PoStatusPill'
import { PurchaseOrderDialog } from './PurchaseOrderDialog'
import { ReceivingSection } from './ReceivingSection'

type Confirm = PoMove | 'reject'
const PAST: Record<Confirm, string> = { submit: 'Submitted', approve: 'Approved', reject: 'Rejected', cancel: 'Cancelled' }

/** One purchase order with its lines and the moves its status and the viewer's rights allow. */
export function PurchaseOrderDetailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (message?: string) => void }) {
  const load = useLoad(async () => (await posApi.get(id)).purchaseOrder, `po:${id}`)
  const [shown, setShown] = useState<PurchaseOrder | null>(null)
  const [opened, setOpened] = useState<PurchaseOrder | null>(null)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [reason, setReason] = useState('')
  const [stale, setStale] = useState(false)
  const caps = useCaps()
  const save = useVersionedSave<PurchaseOrder>(`po-move:${id}`, 'Purchase order')

  const po = shown ?? load.data
  if (po && !opened) setOpened(po)

  const move = async (m: Confirm) => {
    if (!po) return
    const result = await save.run(
      async () => (m === 'reject' ? await posApi.reject(po.id, po.version, reason.trim()) : await posApi.move(po.id, po.version, m)).purchaseOrder,
      setShown,
    )
    if (!result) onChanged()
    else {
      setShown(result)
      setReason('')
      onChanged(`${PAST[m]} ${result.number ? `purchase order ${result.number}` : 'the purchase order'}.`)
    }
  }

  const theirs = save.conflict?.theirs
  const title = po ? (po.number ? `Purchase order ${po.number}` : 'Draft purchase order') : 'Purchase order'

  if (confirm && po) {
    const text: Record<Confirm, string> = {
      submit: `This gives the order its internal reference, freezes its lines and sends it for approval. Total ${formatMinorText(po.totalMinor)} to ${po.supplier.name ?? 'the supplier'}. You will not be able to approve it yourself.`,
      approve: `Approve purchase order ${po.number ?? ''} for ${formatMinorText(po.totalMinor)} to ${po.supplier.name ?? 'the supplier'}?`,
      reject: `Reject purchase order ${po.number ?? ''}? The creator sees your reason. A rejected order cannot be changed or approved later.`,
      cancel: po.number ? `Purchase order ${po.number} keeps its reference and can no longer be approved or used.` : 'This draft will not get a reference and cannot be submitted afterwards.',
    }
    const heading: Record<Confirm, string> = { submit: 'Submit this purchase order?', approve: 'Approve this purchase order?', reject: 'Reject this purchase order?', cancel: 'Cancel this purchase order?' }
    const yes: Record<Confirm, string> = { submit: 'Yes, submit', approve: 'Yes, approve', reject: 'Yes, reject', cancel: 'Yes, cancel order' }
    return (
      <Dialog title={heading[confirm]} onClose={() => setConfirm(null)}>
        <div className="flex flex-col gap-4">
          <p className="text-[13px]">{text[confirm]}</p>
          {confirm === 'reject' ? (
            <Label label="Reason for rejecting">
              <Textarea value={reason} required aria-required="true" aria-invalid={reason.trim() === '' ? true : undefined} maxLength={500} onChange={(e) => setReason(e.target.value)} />
              {reason.trim() === '' ? <span className="text-xs font-normal text-bad">Give a reason to reject. The button stays off until you do.</span> : null}
            </Label>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Back</Button>
            <Button
              variant={confirm === 'cancel' || confirm === 'reject' ? 'destructive' : 'primary'}
              disabled={confirm === 'reject' && reason.trim() === ''}
              onClick={() => {
                const m = confirm
                setConfirm(null)
                void move(m)
              }}
            >
              {yes[confirm]}
            </Button>
          </div>
        </div>
      </Dialog>
    )
  }

  if (editing && po) {
    return (
      <PurchaseOrderDialog
        order={po}
        onClose={() => setEditing(false)}
        onStale={(current) => {
          setShown(current)
          setEditing(false)
          setStale(true)
        }}
        onSaved={(o) => {
          setShown(o)
          setEditing(false)
          onChanged('Saved the draft.')
        }}
      />
    )
  }

  const blockedApprover = po && caps?.purchasingApprove && po.status === 'submitted' && !po.canDecide

  return (
    <Dialog title={title} onClose={onClose} wide>
      {load.state === 'loading' && !po ? <Loading label="Loading purchase order" /> : null}
      {load.state === 'error' && !po ? <ErrorState message={load.error} onRetry={load.reload} /> : null}
      {po ? (
        <div className="flex flex-col gap-4">
          {theirs && opened ? (
            <ConflictNote
              message={save.conflict!.message}
              fields={[
                { label: 'Status', theirs: PO_LABELS[theirs.status], mine: PO_LABELS[opened.status] },
                { label: 'Total', theirs: formatMinorText(theirs.totalMinor), mine: formatMinorText(opened.totalMinor) },
                { label: 'Expected on', theirs: theirs.expectedOn ?? '', mine: opened.expectedOn ?? '' },
              ]}
            />
          ) : null}
          {stale ? (
            <p role="alert" className="rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[13px] text-muted">
              Someone else changed this purchase order while you were editing, so it can no longer be edited. This is how it stands now.
            </p>
          ) : null}
          {save.error ? (
            <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">
              {save.error.message}
            </p>
          ) : null}
          {po.status === 'approved' && po.receiving && po.receiving !== 'open' ? (
            <p role="status" className="rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[13px] text-muted">
              Goods were received against this purchase order, so it cannot be cancelled.
            </p>
          ) : null}
          {blockedApprover ? (
            <p role="status" className="rounded-xl border border-warn/40 bg-warn/10 px-3.5 py-2.5 text-[13px] text-muted">
              You created or submitted this purchase order, so another approver must decide it.
            </p>
          ) : null}
          <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Status</dt>
              <dd className="flex items-center gap-1.5">
                <PoStatusPill status={po.status} />
                {po.receiving && po.receiving !== 'open' ? <ReceivingPill state={po.receiving} /> : null}
                {po.isSample ? <SampleBadge /> : null}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Internal reference</dt>
              <dd>{po.number ?? <span className="text-faint">Given when submitted</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Supplier</dt>
              <dd>{po.supplier.name ?? 'Supplier'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Project</dt>
              <dd>{po.project ? <a className="text-accent underline" href={`#/operations/projects/${po.project.id}`}>{po.project.code} {po.project.name}</a> : <span className="text-faint">None</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Order date</dt>
              <dd>{po.orderedOn}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Expected on</dt>
              <dd>{po.expectedOn ?? <span className="text-faint">No date</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Memo</dt>
              <dd className="whitespace-pre-wrap">{po.memo ?? <span className="text-faint">None</span>}</dd>
            </div>
            {po.rejectReason ? (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">Reason for rejecting</dt>
                <dd className="whitespace-pre-wrap">{po.rejectReason}</dd>
              </div>
            ) : null}
          </dl>
          <div className="overflow-x-auto">
            <table className="dt min-w-[560px]">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Description</th>
                  <th scope="col" className="r">
                    Quantity
                  </th>
                  {po.status === 'approved' ? (
                    <>
                      <th scope="col" className="r">
                        Received
                      </th>
                      <th scope="col" className="r">
                        Remaining
                      </th>
                    </>
                  ) : null}
                  <th scope="col" className="r">
                    Agreed unit price
                  </th>
                  <th scope="col" className="r">
                    Line total
                  </th>
                </tr>
              </thead>
              <tbody>
                {(po.lines ?? []).map((l) => (
                  <tr key={l.lineNo}>
                    <td className="num">{l.lineNo}</td>
                    <td>
                      {l.description}
                      {l.itemSku ? <span className="ml-1.5 text-xs text-muted">{l.itemSku}</span> : null}
                    </td>
                    <td className="r tabular-nums">{formatMilli(l.quantityMilli)}</td>
                    {po.status === 'approved' ? (
                      <>
                        <td className="r tabular-nums">{formatMilli(l.receivedMilli)}</td>
                        <td className="r tabular-nums">{formatMilli(l.remainingMilli)}</td>
                      </>
                    ) : null}
                    <td className="r num">{formatPeso(l.unitPriceMinor)}</td>
                    <td className="r num">{formatMinorText(l.lineTotalMinor)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={po.status === 'approved' ? 6 : 4} className="r">
                    Total, no tax
                  </th>
                  <td className="r num font-semibold">{formatMinorText(po.totalMinor)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {po.status === 'approved' ? (
            <ReceivingSection
              po={po}
              onStale={() => {
                // Fetch the order again without unmounting the open dialog.
                void posApi.get(id).then((r) => setShown(r.purchaseOrder), () => {})
              }}
              onChanged={(message) => {
                setShown(null)
                load.reload()
                onChanged(message)
              }}
            />
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {po.canEdit && po.status === 'draft' ? (
              <>
                <Button onClick={() => setEditing(true)}>Edit draft</Button>
                <Button variant="danger" disabled={save.busy} onClick={() => setConfirm('cancel')}>
                  Cancel order
                </Button>
                <Button variant="primary" disabled={save.busy || po.lineCount === 0} onClick={() => setConfirm('submit')}>
                  Submit for approval
                </Button>
              </>
            ) : null}
            {po.canEdit && (po.status === 'submitted' || (po.status === 'approved' && po.receiving === 'open')) ? (
              <Button variant="danger" disabled={save.busy} onClick={() => setConfirm('cancel')}>
                Cancel order
              </Button>
            ) : null}
            {po.canDecide ? (
              <>
                <Button disabled={save.busy} onClick={() => setConfirm('reject')}>
                  Reject
                </Button>
                <Button variant="primary" disabled={save.busy} onClick={() => setConfirm('approve')}>
                  Approve
                </Button>
              </>
            ) : null}
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
