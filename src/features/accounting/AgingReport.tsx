import { useState } from 'react'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { get } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { DocumentDetailDialog } from './DocumentDetailDialog'
import { KIND_LABELS, type DocumentKind } from './kinds'

const BUCKETS = [
  ['current', 'Not yet due'], ['days1to30', '1 to 30 days'], ['days31to60', '31 to 60 days'], ['days61to90', '61 to 90 days'], ['over90', 'Over 90 days'],
] as const
type Bucket = (typeof BUCKETS)[number][0]

interface AgingRow {
  id: string; kind: DocumentKind; number: string | null; accountId: string; accountName: string | null
  entryOn: string; dueOn: string; totalMinor: string; outstandingMinor: string; bucket: Bucket
}
interface AccountGroup { accountId: string; accountName: string | null; documentCount: number; totals: Record<Bucket, string>; totalMinor: string }
interface AgingBase { asOf: string; rows: AgingRow[]; documentCount: number; byAccount: AccountGroup[] }
type Aging =
  | (AgingBase & { state: 'ready'; totals: Record<Bucket, string>; grandTotalMinor: string })
  | (AgingBase & { state: 'empty'; totals: null; grandTotalMinor: null })

const TITLES = { 'receivables-aging': 'Receivables aging', 'payables-aging': 'Payables aging' } as const
const PARTY = { 'receivables-aging': 'Customer', 'payables-aging': 'Supplier' } as const

const none = (
  <>
    <span aria-hidden="true" className="text-faint">-</span>
    <span className="sr-only">none</span>
  </>
)
/** Amount in its bucket column, "none" elsewhere. */
const amountCell = (minor: string) => (minor === '0' ? none : <Money minor={minor} />)

export function AgingReport({ kind, url, path, accounts }: {
  kind: keyof typeof TITLES; url: string; path: string; accounts: { id: string; code: string; name: string }[]
}) {
  const report = useLoad(() => get<Aging>(url), url)
  const [open, setOpen] = useState<string | null>(null)
  if (report.state === 'loading') return <Loading label="Running the report" />
  if (report.state === 'error') return <ErrorState message={report.error} onRetry={report.reload} />
  const data = report.data
  const rowsByAccount = new Map<string, AgingRow[]>()
  for (const r of data.rows) rowsByAccount.set(r.accountId, [...(rowsByAccount.get(r.accountId) ?? []), r])
  const heading = `${TITLES[kind]} as of ${data.asOf}`
  if (data.state === 'empty') return <><h3 className="mb-2 text-[14px] font-semibold">{heading}</h3><EmptyState title="Nothing is owing on this date" /></>
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-[14px] font-semibold">{heading}</h3>
      <p className="text-xs text-muted num">
        {data.documentCount === 1 ? '1 open document' : `${data.documentCount} open documents`}, from posted documents and their settlements. Amounts in PHP.
      </p>
      <div className="overflow-x-auto">
        <table className="dt min-w-[820px]">
          <caption className="sr-only">{TITLES[kind]}</caption>
          <thead>
            <tr>
              <th scope="col">{PARTY[kind]} and document</th>
              <th scope="col">Date</th>
              <th scope="col">Due</th>
              {BUCKETS.map(([k, label]) => <th key={k} scope="col" className="r">{label}</th>)}
              <th scope="col" className="r">Total owing</th>
            </tr>
          </thead>
          {data.byAccount.map((g) => (
            <tbody key={g.accountId}>
              <tr>
                <th scope="rowgroup" colSpan={9} className="text-left font-semibold">{g.accountName ?? 'Account not shown'}</th>
              </tr>
              {(rowsByAccount.get(g.accountId) ?? []).map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="text-left font-normal">
                    <button type="button" className="cursor-pointer text-accent hover:underline" onClick={() => setOpen(r.id)} aria-label={`Open ${KIND_LABELS[r.kind]} ${r.number}`}>
                      {KIND_LABELS[r.kind]} {r.number}
                    </button>
                  </th>
                  <td className="num">{r.entryOn}</td>
                  <td className="num">{r.dueOn}</td>
                  {BUCKETS.map(([k]) => <td key={k} className="r">{r.bucket === k ? <Money minor={r.outstandingMinor} /> : none}</td>)}
                  <td className="r"><Money minor={r.outstandingMinor} /></td>
                </tr>
              ))}
              <tr className="font-medium">
                <th scope="row" colSpan={3} className="text-left">Subtotal, {g.accountName ?? 'account not shown'}</th>
                {BUCKETS.map(([k]) => <td key={k} className="r">{amountCell(g.totals[k])}</td>)}
                <td className="r"><Money minor={g.totalMinor} /></td>
              </tr>
            </tbody>
          ))}
          <tfoot>
            <tr className="font-semibold">
              <th scope="row" colSpan={3} className="text-left">Total</th>
              {BUCKETS.map(([k]) => <td key={k} className="r"><Money minor={data.totals[k]} /></td>)}
              <td className="r"><Money minor={data.grandTotalMinor} /></td>
            </tr>
          </tfoot>
        </table>
      </div>
      {open ? <DocumentDetailDialog path={path} id={open} accounts={accounts} onClose={() => setOpen(null)} /> : null}
    </div>
  )
}
