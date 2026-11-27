import { useState } from 'react'
import { get, post, put } from '@/lib/api'
import { useLoad } from '@/lib/useLoad'
import { Button } from '@/components/ui/Button'
export interface ConfigRow { id:string; code:string; version:number; name?:string; classification?:string; startsOn?:string; basisPoints?:number }
export function Config({path,chart,editable}:{path:string;chart:boolean;editable:boolean}) {
  const url=path+(chart?'/chart':'/tax-rates')
  const list=useLoad(()=>get<{rows:ConfigRow[]}>(url),url)
  const [edit,select]=useState<ConfigRow | 'new' | null>(null)
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const row=typeof edit==='object'?edit:null
  return <section><h2>{chart?'Chart of accounts':'Tax rates'}</h2>
    {!list.data?<p>{list.error ?? 'Loading...'}</p>:<ul>{list.data.rows.map(r=><li key={r.id}>{r.code} · {chart?r.name+' · '+(r.classification ?? 'Unclassified'):r.startsOn+' · '+r.basisPoints+' basis points'} {editable && <Button onClick={()=>{select(r);fail('')}}>Edit {r.code}</Button>}</li>)}</ul>}
    {editable && <Button onClick={()=>{select('new');fail('')}}>Add {chart?'account':'tax rate'}</Button>}
    {editable && edit && <form key={row?.id ?? 'new'} onSubmit={async e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const body=Object.fromEntries(data)
      const fields=chart?body:{...body,basisPoints:Number(body.basisPoints)}
      wait(true)
      try { if(row) await put(url+'/'+row.id,{...fields,version:row.version}); else await post(url,fields)
        select(null);list.reload();fail('')
      } catch(err){fail(String(err))} finally {wait(false)}
    }}><label>Code <input required name="code" defaultValue={row?.code}/></label>
    {chart?<><label>Name <input required name="name" defaultValue={row?.name}/></label><label>Classification <select required name="classification" defaultValue={row?.classification ?? ''}><option value="">Choose</option>{['asset','liability','equity','income','expense'].map(v=><option key={v}>{v}</option>)}</select></label></>:<><label>Effective date <input required type="date" name="startsOn" defaultValue={row?.startsOn}/></label><label>Rate in basis points <input type="number" min="0" max="10000" required name="basisPoints" defaultValue={row?.basisPoints}/></label></>}
    <Button disabled={busy} type="submit">Save</Button><Button onClick={()=>select(null)}>Cancel</Button></form>}<p role="status">{error}</p></section>
}
