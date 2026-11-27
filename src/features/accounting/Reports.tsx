import { useState } from 'react'
import { Card, CardHeader } from '@/components/ui/Card'
import { SampleBadge } from '@/components/ui/Chip'
import { Input, Label, Select } from '@/components/ui/Field'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { get, qs } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { AgingReport } from './AgingReport'

const REPORTS = [
  { value: 'trial-balance', label: 'Trial balance', ranged: false },
  { value: 'general-ledger', label: 'General ledger', ranged: true },
  { value: 'profit-and-loss', label: 'Profit and loss', ranged: true },
  { value: 'balance-sheet', label: 'Balance sheet', ranged: false },
  { value: 'receivables-aging', label: 'Receivables aging', ranged: false },
  { value: 'payables-aging', label: 'Payables aging', ranged: false },
] as const
type Kind = (typeof REPORTS)[number]['value']

interface Row {
  accountId: string
  code: string
  name: string
  classification: string | null
  debitMinor: string
  creditMinor: string
  lineCount: number
  id?: string
  entryOn?: string
  memo?: string
  lineNo?: number
}
interface Report { state: 'ready' | 'empty' | 'classification-required'; lineCount: number; totals: Record<string, string> | null; rows: Row[] }

const TOTAL_LABELS: Record<string, string> = {
  debitMinor: 'Total debits',
  creditMinor: 'Total credits',
  income: 'Income',
  expenses: 'Expenses',
  netIncome: 'Net income',
  assets: 'Assets',
  liabilities: 'Liabilities',
  postedEquity: 'Posted equity',
  unclosedEarnings: 'Earnings not yet closed',
  equity: 'Equity with earnings',
}

const capital = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Unclassified')

/** The balance in the account's natural direction, in BigInt so nothing is rounded. */
function balance(row: Row): string {
  const net = BigInt(row.debitMinor) - BigInt(row.creditMinor)
  return String(row.classification === 'asset' || row.classification === 'expense' ? net : -net)
}

interface LedgerAccount { id: string; code: string; name: string }

export function Reports({ path, sample, accounts }: { path: string; sample: boolean; accounts: LedgerAccount[] }) {
  const [kind, setKind] = useState<Kind>('trial-balance')
  const [from, setFrom] = useState('')
  const [through, setThrough] = useState('')
  const report = REPORTS.find((r) => r.value === kind)!
  const aging = kind === 'receivables-aging' || kind === 'payables-aging'
  return (
    <Card>
      <CardHeader title="Reports" meta={sample ? <SampleBadge /> : undefined} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Label label="Report" className="min-w-48">
          <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {REPORTS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Label>
        {report.ranged ? (
          <Label label="From (optional)">
            <Input type="date" className="w-44" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Label>
        ) : null}
        <Label label={aging ? 'As of (through)' : 'Through'}>
          <Input type="date" className="w-44" value={through} onChange={(e) => setThrough(e.target.value)} />
        </Label>
      </div>
      {through && aging ? (
        <AgingReport kind={kind} url={`${path}/reports/${kind}${qs({ through })}`} path={path} accounts={accounts} />
      ) : through ? (
        <Results kind={kind} url={`${path}/reports/${kind}${qs({ through, from: report.ranged ? from : undefined })}`} />
      ) : (
        <p className="text-[13px] text-muted">Choose a through date to run the report.</p>
      )}
    </Card>
  )
}

function Results({ kind, url }: { kind: Kind; url: string }) {
  const report = useLoad(() => get<Report>(url), url)
  if (report.state === 'loading') return <Loading label="Running the report" />
  if (report.state === 'error') return <ErrorState message={report.error} onRetry={report.reload} />
  const { rows, totals, state, lineCount } = report.data
  if (state === 'empty') return <EmptyState title="No posted journal lines in this range" />
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted num">From {lineCount === 1 ? '1 posted journal line' : `${lineCount} posted journal lines`}. Amounts in PHP.</p>
      {state === 'classification-required' ? (
        <>
          <p role="alert" className="text-[13px] text-warn">These accounts have postings but no classification. Classify them under Chart of accounts to run this report.</p>
          <ReportTable caption="Accounts that need a classification" rows={rows} columns={['account', 'lines']} />
        </>
      ) : (
        <>
          <ReportTable
            caption={REPORTS.find((r) => r.value === kind)!.label}
            rows={rows}
            columns={
              kind === 'general-ledger'
                ? ['account', 'date', 'memo', 'debit', 'credit']
                : kind === 'trial-balance'
                  ? ['account', 'classification', 'debit', 'credit']
                  : ['account', 'classification', 'balance']
            }
          />
          {totals ? (
            <dl className="grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-[13.5px]">
              {Object.entries(totals).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{TOTAL_LABELS[k] ?? k}</dt>
                  <dd className="text-right"><Money minor={v} /></dd>
                </div>
              ))}
            </dl>
          ) : null}
        </>
      )}
    </div>
  )
}

type Column = 'account' | 'classification' | 'date' | 'memo' | 'debit' | 'credit' | 'balance' | 'lines'
const HEADERS: Record<Column, string> = {
  account: 'Account', classification: 'Classification', date: 'Date', memo: 'Memo', debit: 'Debit', credit: 'Credit', balance: 'Balance', lines: 'Lines',
}
const RIGHT = new Set<Column>(['debit', 'credit', 'balance', 'lines'])

function cell(row: Row, column: Column) {
  switch (column) {
    case 'account': return <><span className="font-mono text-[12.5px]">{row.code}</span> {row.name}</>
    case 'classification': return capital(row.classification)
    case 'date': return <span className="num">{row.entryOn}</span>
    case 'memo': return row.memo
    case 'debit': return row.debitMinor === '0' ? <span className="text-faint">-</span> : <Money minor={row.debitMinor} />
    case 'credit': return row.creditMinor === '0' ? <span className="text-faint">-</span> : <Money minor={row.creditMinor} />
    case 'balance': return <Money minor={balance(row)} />
    case 'lines': return <span className="num">{row.lineCount}</span>
  }
}

function ReportTable({ caption, rows, columns }: { caption: string; rows: Row[]; columns: Column[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="dt min-w-[560px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>{columns.map((c) => <th key={c} scope="col" className={RIGHT.has(c) ? 'r' : undefined}>{HEADERS[c]}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={`${row.accountId}:${row.id ?? ''}:${row.lineNo ?? i}`}>
              {columns.map((c) => <td key={c} className={RIGHT.has(c) ? 'r' : undefined}>{cell(row, c)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
