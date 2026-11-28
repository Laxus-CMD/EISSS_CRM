import { shortDate } from '@shared/dates'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Pill, SampleBadge, type Tone } from '@/components/ui/Chip'
import { Money } from '@/components/ui/Money'
import { EmptyState, ErrorState, Loading } from '@/components/ui/States'
import { routeHref } from '@/lib/route'
import { useLoad } from '@/lib/useLoad'
import { useMe } from '@/store/useAuthStore'
import { RECEIVABLES_PAGE_SIZE, receivablesApi, type AccountMoneyData, type InvoiceStatus } from './receivablesApi'

const STATUS: Record<InvoiceStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'neutral' },
  partial: { label: 'Partly paid', tone: 'warn' },
  paid: { label: 'Paid', tone: 'good' },
  voided: { label: 'Voided', tone: 'neutral' },
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 text-[18px] font-semibold tracking-[-0.01em] tabular-nums">{children}</dd>
    </div>
  )
}

/** Invoices, payments received and balance of one account, as of today. Only for people who may read receivables. */
export function AccountMoney({ accountId }: { accountId: string }) {
  const me = useMe()
  if (!me?.caps.receivablesRead || me.caps.accountsRead === 'none') return null
  return <MoneyPanel accountId={accountId} canOpenDocuments={me.caps.accountingRead} />
}

function MoneyPanel({ accountId, canOpenDocuments }: { accountId: string; canOpenDocuments: boolean }) {
  const [offset, setOffset] = useState(0)
  const res = useLoad(() => receivablesApi.forAccount(accountId, offset), `receivables:${accountId}:${offset}`)
  const link = (entityId: string, text: string): ReactNode =>
    canOpenDocuments ? (
      <a href={routeHref({ page: 'accounting', id: entityId, tab: 'documents' })} className="text-accent hover:underline">
        {text}
      </a>
    ) : (
      text
    )

  return (
    <Card aria-label="Invoices and payments received">
      <CardHeader title="Invoices and payments received" meta={res.state === 'ready' ? `as of today, ${res.data.asOf}` : 'as of today'} />
      {res.state === 'loading' ? <Loading label="Loading invoices and payments" /> : null}
      {res.state === 'error' ? <ErrorState message={res.error} onRetry={res.reload} /> : null}
      {res.state === 'ready' ? <Ready data={res.data} offset={offset} onPage={setOffset} link={link} /> : null}
    </Card>
  )
}

function Ready({ data, offset, onPage, link }: { data: AccountMoneyData; offset: number; onPage: (n: number) => void; link: (entityId: string, text: string) => ReactNode }) {
  const { summary, invoices, receipts, asOf } = data
  const most = Math.max(invoices.total, receipts.total)
  const empty = invoices.total === 0 && receipts.total === 0
  return (
    <>
      {empty ? null : (
        <>
      <dl className="m-0 grid grid-cols-1 gap-4 sm:grid-cols-3" aria-label="Totals as of today">
        <Figure label="Invoiced">
          <Money minor={summary.invoicedMinor} />
        </Figure>
        <Figure label="Received">
          <Money minor={summary.receivedMinor} />
        </Figure>
        <Figure label="Balance">
          <Money minor={summary.balanceMinor} />
        </Figure>
      </dl>
      <p className="mt-2 text-xs text-muted">
        {summary.openCount === 1 ? '1 invoice is open' : `${summary.openCount} invoices are open`}
        {summary.overdueCount ? (
          <>
            {', '}
            <span className="font-medium text-bad">
              {summary.overdueCount} overdue (<Money minor={summary.overdueMinor} />)
            </span>
          </>
        ) : null}
        . Voided invoices are not counted.
      </p>
        </>
      )}

      {empty ? (
        <div className="mt-4">
          <EmptyState title="No invoices yet">Posted invoices and receipts for this account show here.</EmptyState>
        </div>
      ) : (
        <>
          <h3 className="mt-5 mb-2 text-[13px] font-semibold">Invoices</h3>
          {invoices.items.length ? (
            <div className="overflow-x-auto">
              <table className="dt min-w-[560px]">
                <caption className="sr-only">Invoices of this account, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Date</th>
                    <th scope="col">Due</th>
                    <th scope="col" className="r">
                      Total
                    </th>
                    <th scope="col" className="r">
                      Outstanding
                    </th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.items.map((i) => (
                    <tr key={i.id}>
                      <td className="whitespace-nowrap">
                        {link(i.entityId, `#${i.number}`)} {i.isSample ? <SampleBadge /> : null}
                      </td>
                      <td className="whitespace-nowrap text-muted tabular-nums">{shortDate(i.entryOn, asOf)}</td>
                      <td className="whitespace-nowrap text-muted tabular-nums">{shortDate(i.dueOn, asOf)}</td>
                      <td className="r">
                        <Money minor={i.totalMinor} />
                      </td>
                      <td className="r">{i.status === 'voided' ? <span className="text-faint">Not counted</span> : <Money minor={i.outstandingMinor} />}</td>
                      <td>
                        <Pill tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Pill>
                        {i.group === 'overdue' ? (
                          <Pill tone="bad" className="ml-1">
                            Overdue
                          </Pill>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-[13px] text-muted">No invoices on this page.</p>
          )}

          <h3 className="mt-5 mb-2 text-[13px] font-semibold">Payments received</h3>
          {receipts.items.length ? (
            <div className="overflow-x-auto">
              <table className="dt min-w-[480px]">
                <caption className="sr-only">Payments received for this account, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Receipt</th>
                    <th scope="col">Date</th>
                    <th scope="col">For invoice</th>
                    <th scope="col" className="r">
                      Amount
                    </th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.items.map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">
                        {link(r.entityId, `#${r.number}`)} {r.isSample ? <SampleBadge /> : null}
                      </td>
                      <td className="whitespace-nowrap text-muted tabular-nums">{shortDate(r.entryOn, asOf)}</td>
                      <td className="whitespace-nowrap text-muted">{r.appliesToNumber ? `#${r.appliesToNumber}` : 'None'}</td>
                      <td className="r">{r.status === 'voided' ? <span className="text-faint">Not counted</span> : <Money minor={r.totalMinor} />}</td>
                      <td>
                        <Pill tone={r.status === 'voided' ? 'neutral' : 'good'}>{r.status === 'voided' ? 'Voided' : 'Received'}</Pill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-[13px] text-muted">No payments received on this page.</p>
          )}

          {most > RECEIVABLES_PAGE_SIZE ? (
            <nav aria-label="Invoice and receipt pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                Showing {offset + 1} to {Math.min(offset + RECEIVABLES_PAGE_SIZE, most)} of {most}
              </span>
              <span className="flex gap-2">
                <Button size="sm" disabled={offset === 0} onClick={() => onPage(Math.max(0, offset - RECEIVABLES_PAGE_SIZE))}>
                  Previous
                </Button>
                <Button size="sm" disabled={offset + RECEIVABLES_PAGE_SIZE >= most} onClick={() => onPage(offset + RECEIVABLES_PAGE_SIZE)}>
                  Next
                </Button>
              </span>
            </nav>
          ) : null}
        </>
      )}
    </>
  )
}
