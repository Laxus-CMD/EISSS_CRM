import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { get,post } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useAuthStore } from '@/store/useAuthStore'
import type { TaxRate as ConfigRow } from './Config'
import { KIND_LABELS, type DocumentKind } from './kinds'

interface Doc { id:string; kind:DocumentKind; number:string|null; version:number; creator:string; approver:string|null; journalId:string|null; netMinor:string; taxMinor:string; totalMinor:string; payload:{memo:string;accountId:string;entryOn:string} }
// Build plan 3.3 replaces this screen. The server works out tax and the journal; the client sends items and a tax code only.
interface Props { path:string; sample:boolean }
export function Documents({path,sample}:Props) {
  const me=useAuthStore(s=>s.me)
  const url=path+'/documents'
  const list=useLoad(()=>get<{documents:Doc[]}>(url),url)
  const rates=useLoad(()=>get<{rows:ConfigRow[]}>(path+'/tax-rates'),path)
  const [kind,choose]=useState('invoice')
  const [items,itemCount]=useState(1)
  const [requestId,newId]=useState(()=>crypto.randomUUID())
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const settlement=kind==='receipt'||kind==='payment'
  async function action(d:Doc,name:string){
    wait(true)
    try {await post(url+'/'+d.id+'/'+name,{version:d.version});list.reload();fail('')}catch(e){fail(String(e))}finally{wait(false)}
  }
  return <section className="space-y-3"><h2>Documents</h2><p>Test documents · Invalid for official use</p>
    {!list.data?<p>{list.error ?? 'Loading documents...'}</p>:list.data.documents.length===0?<p>No documents.</p>:<ul>{list.data.documents.map(d=>{
      const needs=['bill','receipt','payment'].includes(d.kind)
      return <li key={d.id}>{KIND_LABELS[d.kind]} {d.number} · {d.payload.memo} · {d.totalMinor} centavos · {d.journalId?'Posted':d.approver?'Approved':needs?'Awaiting approval':'Draft'}
      {!d.journalId && needs && !d.approver && me?.caps.accountingClose && me.user.id!==d.creator && <Button disabled={busy} onClick={()=>void action(d,'approve')}>Approve</Button>}
      {!d.journalId && (!needs||d.approver) && me?.caps.journalPost && <Button disabled={busy} onClick={()=>void action(d,'post')}>Post document</Button>}</li>
    })}</ul>}
    {sample && me?.caps.journalPost && <form className="grid gap-2" onSubmit={async e=>{
      e.preventDefault()
      const form=e.currentTarget
      const data=new FormData(form)
      const val=(k:string)=>String(data.get(k)??'')
      const body={requestId,kind,accountId:val('party'),entryOn:val('entryOn'),memo:val('memo'),dealId:val('deal')||undefined,dueOn:val('dueOn')||undefined,appliesTo:val('target')||undefined,
        taxCode:val('taxCode')||undefined,items:Array.from({length:items},(_,i)=>({description:val('desc'+i),netMinor:val('net'+i)}))}
      wait(true)
      try {await post(url,body);form.reset();choose('invoice');itemCount(1);newId(crypto.randomUUID());list.reload();fail('')}catch(err){fail(String(err))}finally{wait(false)}
    }}><h3>Create document</h3><label>Document type <select value={kind} onChange={e=>choose(e.target.value)}>{(Object.keys(KIND_LABELS) as DocumentKind[]).map(k=><option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select></label>
    <label>Customer or supplier account ID <input required name="party"/></label>{kind==='invoice' && <label>Deal ID (optional) <input name="deal"/></label>}
    {settlement && <label>Apply to <select required name="target"><option value="">Choose posted document</option>{list.data?.documents.filter(d=>d.journalId && d.kind===(kind==='receipt'?'invoice':'bill')).map(d=><option key={d.id} value={d.id}>{d.number} · {d.payload.memo}</option>)}</select></label>}
    <label>Document date <input required type="date" name="entryOn"/></label><label>Due date <input type="date" name="dueOn"/></label><label>Memo <input required name="memo"/></label>
    {Array.from({length:items},(_,i)=><fieldset key={i}><legend>Item {i+1}</legend><label>Description <input required name={'desc'+i}/></label><label>Net centavos <input required pattern="[0-9]+" name={'net'+i}/></label></fieldset>)}
    {!settlement && <label>Tax code <select name="taxCode"><option value="">Untaxed</option>{[...new Set(rates.data?.rows.map(r=>r.code))].map(c=><option value={c} key={c}>{c}</option>)}</select></label>}
    {rates.error && <p role="alert">{rates.error}</p>}
    <div><Button disabled={items>=100} onClick={()=>itemCount(items+1)}>Add item</Button><Button disabled={items===1} onClick={()=>itemCount(items-1)}>Remove last item</Button></div>
<Button disabled={busy} type="submit">Create draft</Button></form>}
    <p role="status">{error}</p></section>
}
