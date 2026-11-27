import { useState } from 'react'
import { get, qs } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'

const names = ['general-ledger','trial-balance','profit-and-loss','balance-sheet','receivables-aging','payables-aging']
const label = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('-', ' ')
interface Report { state: string; lineCount?: number; documentCount?: number; totals: Record<string,string> | null; rows: Record<string,string | number | null>[] }
export function Reports({ path }: { path: string }) {
  const [kind, select] = useState(names[0]!)
  const [from, start] = useState('')
  const [through, end] = useState('')
  const ranged = kind === 'general-ledger' || kind === 'profit-and-loss'
  return <section className="space-y-3"><h2>Reports</h2><label>Report <select value={kind} onChange={e=>select(e.target.value)}>{names.map(n=><option value={n} key={n}>{label(n)}</option>)}</select></label>
    {ranged && <label>From <input type="date" value={from} onChange={e=>start(e.target.value)} /></label>}
    <label>Through <input type="date" value={through} onChange={e=>end(e.target.value)} /></label>
    {through && <Results url={path+'/reports/'+kind+qs({through,from:ranged ? from : undefined})} />}</section>
}
function Results({url}:{url:string}) {
  const report = useLoad(()=>get<Report>(url),url)
  if (!report.data) return <p role="status">{report.error ?? 'Loading report...'}</p>
  const {rows, totals, state, lineCount, documentCount} = report.data
  const keys = Object.keys(rows[0] ?? {})
  return <><p>{documentCount !== undefined ? documentCount+' documents' : lineCount+' journal lines'} · Amounts in PHP centavos</p>
    {state==='empty' && <p>No matching records.</p>}{state==='classification-required' && <p>Classify the listed accounts in Setup to calculate this report.</p>}
    {totals && <dl>{Object.entries(totals).map(([k,v])=><div key={k}><dt className="inline capitalize">{label(k)} </dt><dd className="inline tabular-nums">{v}</dd></div>)}</dl>}
    {rows.length>0 && <div className="overflow-x-auto"><table><thead><tr>{keys.map(k=><th className="px-2 capitalize" key={k}>{label(k)}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{keys.map(k=><td className="px-2 tabular-nums" key={k}>{r[k] ?? 'Unspecified'}</td>)}</tr>)}</tbody></table></div>}</>
}
