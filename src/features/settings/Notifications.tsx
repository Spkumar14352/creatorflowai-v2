import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import type {SupabaseClient} from '@supabase/supabase-js'
import {noticeCategories} from './data'

type Item={id:number;brand_id:string|null;title:string;target:string;category:string;created_at:string;is_read:boolean}
type Page={unread:number;items:Item[]}
const routes=new Set(['/queue','/exports','/approvals','/publishing','/agents','/billing','/settings','/support'])
export async function notifications(client:SupabaseClient,workspace:string,category='',before:number|null=null,signal?:AbortSignal) {
  let request=client.rpc('cfa_notification_list',{p_workspace:workspace,p_category:category||null,p_before:before})
  if(signal)request=request.abortSignal(signal)
  const {data,error}=await request
  if(error||!data)throw new Error('Notifications are unavailable.')
  return data as Page
}

export function NotificationBell({client,workspace}:{client:SupabaseClient;workspace:string}) {
  const [count,setCount]=useState<number|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    function refresh() {
      void notifications(client,workspace,'',null,abort.signal).then((result)=>{
        if(!abort.signal.aborted)setCount(result.unread)
      },()=>{if(!abort.signal.aborted)setCount(null)})
    }
    refresh()
    const timer=window.setInterval(refresh,30000)
    window.addEventListener('cfa-notification-read',refresh)
    return ()=>{abort.abort();window.clearInterval(timer);window.removeEventListener('cfa-notification-read',refresh)}
  },[client,workspace])
  return <Link className="studio-secondary inline-flex items-center gap-2" to="/notifications" aria-label={count===null?'Notifications':'Notifications, '+count+' unread'}>
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-2 7-2 9h16c0-2-2-2-2-9M10 21h4" />
    </svg>
    {count!==null&&count>0&&<span>{count}</span>}
  </Link>
}

export function NotificationCenter({client,workspace,selectBrand}:{client:SupabaseClient;workspace:string;selectBrand:(id:string)=>void}) {
  const [page,setPage]=useState<Page|null>(null)
  const [category,setCategory]=useState('')
  const [before,setBefore]=useState<number|null>(null)
  const [revision,refresh]=useState(0)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    void notifications(client,workspace,category,before,abort.signal).then((result)=>{
      if(!abort.signal.aborted)setPage(result)
    },()=>{if(!abort.signal.aborted)setError('Notifications could not be loaded.')})
    return ()=>abort.abort()
  },[client,workspace,category,before,revision])
  async function mark(id:number|null,read:boolean) {
    setBusy(true);setError('')
    try {
      const {error}=await client.rpc('cfa_notification_read',{p_workspace:workspace,p_id:id,p_read:read})
      if(error)throw error
      refresh((value)=>value+1)
      window.dispatchEvent(new Event('cfa-notification-read'))
    } catch {setError('Read status could not be saved.')}
    finally {setBusy(false)}
  }
  return <section className="studio-panel grid gap-4">
    <h1>Notifications</h1>
    <div className="flex flex-wrap items-end gap-3">
      <label>Category<select value={category} onChange={(event)=>{setCategory(event.target.value);setBefore(null);setError('')}}>
        <option value="">All categories</option>{noticeCategories.map((item)=><option key={item}>{item}</option>)}
      </select></label>
      <button className="studio-secondary" disabled={busy||!page?.unread} onClick={()=>void mark(null,true)}>Mark all as read</button>
      <button className="studio-secondary" onClick={()=>{setError('');refresh((value)=>value+1)}}>Refresh</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {!page&&!error&&<p role="status">Loading notifications…</p>}
    {page&&!page.items.length&&<p>No notifications in this view.</p>}
    <ul className="divide-y divide-line">{page?.items.map((item)=><li key={item.id} className="grid gap-2 py-3">
      <div className="flex flex-wrap justify-between gap-2"><strong>{item.title}</strong><span className="text-sm text-muted">{item.is_read?'Read':'Unread'}</span></div>
      <p className="text-sm text-muted">{item.category} · {new Date(item.created_at).toLocaleString()}</p>
      <div className="flex flex-wrap gap-3">
        {routes.has(item.target)&&<Link className="studio-link" to={item.target} onClick={()=>{if(item.brand_id)selectBrand(item.brand_id)}}>Open {item.category}</Link>}
        <button className="studio-secondary" disabled={busy} onClick={()=>void mark(item.id,!item.is_read)}>{item.is_read?'Mark unread':'Mark read'}</button>
      </div>
    </li>)}</ul>
    <div className="flex gap-3">
      <button className="studio-secondary" disabled={before===null} onClick={()=>setBefore(null)}>Newest</button>
      <button className="studio-secondary" disabled={page?.items.length!==30} onClick={()=>setBefore(page?.items.at(-1)?.id??null)}>Older</button>
    </div>
  </section>
}
