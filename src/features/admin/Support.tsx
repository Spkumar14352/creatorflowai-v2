import {useEffect,useState,type FormEvent} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import type {Thread} from './data'
type Ticket={id:string;subject:string;status:string;category:string}
export const supportStatuses=['open','assigned','in_progress','waiting_for_customer','resolved','closed']
export const supportCategories=['account','billing','credits','generation','rendering','publishing','analytics','integrations','performance','feature','other']
export function Messages({thread}:{thread:Thread}) {
  return <ul className="grid gap-2">{thread.messages.map((message)=><li key={message.id} className="rounded-card bg-raised p-3">
    <p className="text-xs text-muted">{message.author} · {new Date(message.created_at).toLocaleString()}{message.internal?' · Internal note':''}</p>
    <p className="whitespace-pre-wrap break-words">{message.body}</p>
  </li>)}</ul>
}
export function CustomerSupport({client,workspace}:{client:SupabaseClient;workspace:string}) {
  const [tickets,setTickets]=useState<Ticket[]|null>(null)
  const [open,setOpen]=useState('')
  const [thread,setThread]=useState<Thread|null>(null)
  const [revision,reload]=useState(0)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_support_list',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error)setError('Support history unavailable.')
      else setTickets(data as Ticket[])
    })
    return ()=>abort.abort()
  },[client,workspace,revision])
  useEffect(()=>{
    if(!open)return
    const abort=new AbortController()
    void client.rpc('cfa_support_thread',{p_ticket:open}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error)setError('Ticket unavailable.')
      else setThread(data as Thread)
    })
    return ()=>abort.abort()
  },[client,open,revision])
  async function submit(event:FormEvent<HTMLFormElement>,reply=false) {
    event.preventDefault();setBusy(true);setError('')
    const form=event.currentTarget
    const values=new FormData(form)
    const parameters=reply?{p_ticket:open,p_id:crypto.randomUUID(),p_body:values.get('body')}:
      {p_workspace:workspace,p_id:crypto.randomUUID(),p_category:values.get('category'),p_subject:values.get('subject'),
        p_body:values.get('body'),p_project:String(values.get('project')??'').trim()||null}
    try {
      const {data,error}=await client.rpc(reply?'cfa_support_reply':'cfa_support_create',parameters)
      if(error)throw error
      if(!reply){setOpen(String(data));setThread(null)}
      form.reset();reload((n)=>n+1)
    } catch {setError('Support request could not be confirmed. Check access, intake status and your inputs.')}
    finally {setBusy(false)}
  }
  return <div className="grid gap-4">
    <h1>Support</h1>{error&&<p role="alert" className="studio-panel">{error}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      <form className="studio-panel grid content-start gap-3" onSubmit={(event)=>void submit(event)}>
        <h2>New ticket</h2><label>Category<select name="category">{supportCategories.map((item)=><option key={item}>{item}</option>)}</select></label>
        <label>Subject<input name="subject" required minLength={4} maxLength={140} /></label>
        <label>Description<textarea name="body" required minLength={8} maxLength={5000} /></label>
        <label>Project reference, optional<input name="project" maxLength={36} /></label>
        <p className="text-sm text-muted">Keep passwords, API keys and unrelated project data out of tickets.</p>
        <button className="studio-primary w-fit" disabled={busy}>Create ticket</button>
      </form>
      <section className="studio-panel grid content-start gap-3">
        <h2>Your tickets</h2>
        {!tickets?<p>Loading…</p>:!tickets.length?<p>No tickets yet.</p>:tickets.map((ticket)=><button key={ticket.id} className="studio-secondary text-left" onClick={()=>{
          setOpen(ticket.id);setThread(null);setError('')
        }}>{ticket.subject} · {ticket.status.replaceAll('_',' ')}</button>)}
        {thread&&<><h3>{thread.subject}</h3><Messages thread={thread} />
          {thread.status!=='closed'&&<form className="grid gap-2" onSubmit={(event)=>void submit(event,true)}>
            <label>Reply<textarea name="body" required maxLength={5000} /></label><button className="studio-primary w-fit" disabled={busy}>Send reply</button>
          </form>}
        </>}
      </section>
    </div>
  </div>
}
