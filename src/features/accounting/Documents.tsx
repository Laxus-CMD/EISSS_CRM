import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { get,post } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { useAuthStore } from '@/store/useAuthStore'
import type { TaxRate as ConfigRow } from './Config'

interface Doc { id:string; number:string|null; version:number; creator:string; approver:string|null; journalId:string|null; totalMinor:string; payload:{kind:string;memo:string;accountId:string;entryOn:string} }
interface Props { path:string; sample:boolean; accounts:{id:string;code:string;name:string}[] }
export function Documents({path,sample,accounts}:Props) {
  const me=useAuthStore(s=>s.me)
  const url=path+'/documents'
  const list=useLoad(()=>get<{documents:Doc[]}>(url),url)
  const rates=useLoad(()=>get<{rows:ConfigRow[]}>(path+'/tax-rates'),path)
  const [kind,choose]=useState('invoice')
  const [items,itemCount]=useState(1)
  const [lines,lineCount]=useState(2)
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
      const needs=['bill','receipt','payment'].includes(d.payload.kind)
      return <li key={d.id}>{d.payload.kind} {d.number} · {d.payload.memo} · {d.totalMinor} centavos · {d.journalId?'Posted':d.approver?'Approved':needs?'Awaiting approval':'Draft'}
      {!d.journalId && needs && !d.approver && me?.caps.accountingClose && me.user.id!==d.creator && <Button disabled={busy} onClick={()=>void action(d,'approve')}>Approve</Button>}
      {!d.journalId && (!needs||d.approver) && me?.caps.journalPost && <Button disabled={busy} onClick={()=>void action(d,'post')}>Post document</Button>}</li>
    })}</ul>}
    {sample && me?.caps.journalPost && <form className="grid gap-2" onSubmit={async e=>{
      e.preventDefault()
      const form=e.currentTarget
      const data=new FormData(form)
      const val=(k:string)=>String(data.get(k)??'')
      const body={requestId,kind,accountId:val('party'),entryOn:val('entryOn'),memo:val('memo'),dealId:val('deal')||undefined,dueOn:val('dueOn')||undefined,appliesTo:val('target')||undefined,
        items:Array.from({length:items},(_,i)=>{
          const rate=rates.data?.rows.find(r=>r.id===val('rate'+i))
          return {description:val('desc'+i),netMinor:val('net'+i),tax:rate?{label:rate.code,effectiveOn:rate.startsOn,ratePercent:String(rate.basisPoints!/100),amountMinor:val('tax'+i)}:undefined}
        }),lines:Array.from({length:lines},(_,i)=>({accountId:val('account'+i),debitMinor:val('debit'+i)||'0',creditMinor:val('credit'+i)||'0'}))}
      wait(true)
      try {await post(url,body);form.reset();choose('invoice');itemCount(1);lineCount(2);newId(crypto.randomUUID());list.reload();fail('')}catch(err){fail(String(err))}finally{wait(false)}
    }}><h3>Create document</h3><label>Document type <select value={kind} onChange={e=>choose(e.target.value)}>{['invoice','receipt','bill','expense','payment'].map(k=><option key={k}>{k}</option>)}</select></label>
    <label>Customer or supplier account ID <input required name="party"/></label>{kind==='invoice' && <label>Deal ID (optional) <input name="deal"/></label>}
    {settlement && <label>Apply to <select required name="target"><option value="">Choose posted document</option>{list.data?.documents.filter(d=>d.journalId && d.payload.kind===(kind==='receipt'?'invoice':'bill')).map(d=><option key={d.id} value={d.id}>{d.number} · {d.payload.memo}</option>)}</select></label>}
    <label>Document date <input required type="date" name="entryOn"/></label><label>Due date <input type="date" name="dueOn"/></label><label>Memo <input required name="memo"/></label>
    {Array.from({length:items},(_,i)=><fieldset key={i}><legend>Item {i+1}</legend><label>Description <input required name={'desc'+i}/></label><label>Net centavos <input required pattern="[0-9]+" name={'net'+i}/></label><label>Tax rate <select name={'rate'+i}><option value="">Untaxed</option>{rates.data?.rows.map(r=><option value={r.id} key={r.id}>{r.code} · {r.startsOn}</option>)}</select></label><label>Tax centavos <input pattern="[0-9]+" name={'tax'+i}/></label></fieldset>)}
    {rates.error && <p role="alert">{rates.error}</p>}
    <div><Button disabled={items>=100} onClick={()=>itemCount(items+1)}>Add item</Button><Button disabled={items===1} onClick={()=>itemCount(items-1)}>Remove last item</Button></div>
    {Array.from({length:lines},(_,i)=><fieldset key={i}><legend>Journal line {i+1}</legend><label>Ledger account <select required name={'account'+i}><option value="">Choose</option>{accounts.map(a=><option value={a.id} key={a.id}>{a.code} · {a.name}</option>)}</select></label>{['debit','credit'].map(side=><label key={side}>{side} centavos <input pattern="[0-9]+" name={side+i}/></label>)}</fieldset>)}
    <div><Button disabled={lines>=100} onClick={()=>lineCount(lines+1)}>Add line</Button><Button disabled={lines<=2} onClick={()=>lineCount(lines-1)}>Remove last line</Button></div><Button disabled={busy} type="submit">Create draft</Button></form>}
    <p role="status">{error}</p></section>
}
