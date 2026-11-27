import { z } from 'zod'
import { isoDate, line, uuid } from '../validation.ts'
import { HttpError } from '../http.ts'

export const documentId = uuid.transform(id => id.toLowerCase())
const minor = z.string().regex(/^(0|[1-9][0-9]{0,18})$/).refine(n => BigInt(n) <= 9223372036854775807n)
const tax = z.strictObject({
  label: line(80, 'Tax name').min(1), effectiveOn: isoDate,
  ratePercent: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/), amountMinor: minor,
})
export const documentInput = z.strictObject({
  requestId: documentId, kind: z.enum(['invoice','bill','expense','receipt','payment']),
  accountId: documentId, dealId: documentId.optional(), appliesTo: documentId.optional(),
  entryOn: isoDate, dueOn: isoDate.optional(), memo: line(500,'Memo').min(1),
  items: z.array(z.strictObject({ description: line(200,'Description').min(1), netMinor: minor, tax: tax.optional() })).min(1).max(100),
  lines: z.array(z.strictObject({ accountId: documentId, debitMinor: minor, creditMinor: minor })).min(2).max(100),
})
export function documentTotal(body: z.infer<typeof documentInput>) {
  const settlement = body.kind === 'receipt' || body.kind === 'payment'
  if (settlement !== Boolean(body.appliesTo) || (body.dealId && body.kind !== 'invoice'))
    throw new HttpError(400,'Specify a matching invoice or bill for each settlement. Only invoices may reference deals.')
  let total = 0n
  for (const item of body.items) {
    if (item.tax && item.tax.effectiveOn > body.entryOn) throw new HttpError(400,'Tax is not effective on the document date.')
    total += BigInt(item.netMinor) + BigInt(item.tax?.amountMinor ?? '0')
  }
  let debit = 0n
  let credit = 0n
  for (const l of body.lines) {
    if ((l.debitMinor === '0') === (l.creditMinor === '0')) throw new HttpError(400,'Each line needs one positive side.')
    debit += BigInt(l.debitMinor)
    credit += BigInt(l.creditMinor)
  }
  if (!total || total > 9223372036854775807n || total !== debit || debit !== credit)
    throw new HttpError(400,'Document total and both journal totals must match.')
  return total.toString()
}
