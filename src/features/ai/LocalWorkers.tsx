import {useEffect,useState,type FormEvent} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'

type Worker={id:string;label:string;model:string;last_seen_at:string|null;expires_at:string;revoked_at:string|null}

export function LocalWorkers({client,workspace}:{client:SupabaseClient;workspace:string}) {
 const [rows,setRows]=useState<Worker[]>([])
 const [enabled,setEnabled]=useState(false)
 const [ready,setReady]=useState(false)
 const [token,setToken]=useState('')
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [observedAt,setObservedAt]=useState(()=>Date.now())
 const [revision,refresh]=useState(0)
 useEffect(()=>{
  const abort=new AbortController()
  void client.rpc('cfa_ai_worker_list',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
   if(abort.signal.aborted)return
   if(!error&&data){setEnabled(data.enabled);setRows(data.workers);setObservedAt(Date.now())}
   setReady(true)
  })
  return ()=>abort.abort()
 },[client,workspace,revision])

 async function register(event:FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const form=event.currentTarget
  const values=new FormData(form)
  setBusy(true);setError('');setToken('')
  const hex=(data:Uint8Array)=>Array.from(data,(byte)=>byte.toString(16).padStart(2,'0')).join('')
  try {
   const secret=hex(crypto.getRandomValues(new Uint8Array(32)))
   const hash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))))
   const {error}=await client.rpc('cfa_ai_local_worker_manage',{p_workspace:workspace,p_id:crypto.randomUUID(),
    p_action:'register',p_label:values.get('label'),p_model:values.get('model'),p_hash:hash})
   if(error)throw error
   setToken(secret);form.reset();refresh((value)=>value+1)
  } catch {setError('Registration unavailable. Check the workspace policy and model name.')}
  finally {setBusy(false)}
 }

 async function revoke(worker:Worker) {
  if(!window.confirm('Revoke '+worker.label+'?'))return
  setBusy(true);setError('')
  const result=await client.rpc('cfa_ai_local_worker_manage',{p_workspace:workspace,p_id:worker.id,p_action:'revoke'})
  if(result.error)setError('Worker revocation could not be confirmed.')
  else {setToken('');refresh((value)=>value+1)}
  setBusy(false)
 }

 return <div className="grid gap-3">
  <p>Ollama remains on your computer. The registered worker connects out to the V2 project over HTTPS.</p>
  {ready&&!enabled&&<p className="text-sm text-muted">This workspace has no enabled Local AI policy.</p>}
  {enabled&&<form className="grid max-w-lg gap-2" onSubmit={(event)=>void register(event)}>
   <label>Worker label<input name="label" required maxLength={80} /></label>
   <label>Installed Ollama model<input name="model" required maxLength={120} placeholder="Exact name from ollama list" /></label>
   <button className="studio-primary w-fit" disabled={busy}>Register worker</button>
  </form>}
  {token&&<div className="grid gap-2"><label>Worker token shown once<input className="font-mono" value={token} readOnly
    onFocus={(event)=>event.currentTarget.select()} /></label>
   <button className="studio-secondary w-fit" onClick={()=>setToken('')}>Hide token</button></div>}
  {error&&<p role="alert">{error}</p>}
  <button className="studio-secondary w-fit" onClick={()=>refresh((value)=>value+1)}>Refresh workers</button>
  <ul className="divide-y divide-line">{rows.map((worker)=><li key={worker.id} className="grid gap-1 py-2">
   <strong className="break-words">{worker.label}</strong><p className="break-words text-sm">{worker.model}</p>
   <p className="text-sm text-muted">{worker.revoked_at?'Revoked':Date.parse(worker.expires_at)<=observedAt?'Expired':
    worker.last_seen_at?'Worker seen '+new Date(worker.last_seen_at).toLocaleString():'Awaiting worker heartbeat'}</p>
   {!worker.revoked_at&&<button className="studio-secondary w-fit" disabled={busy} onClick={()=>void revoke(worker)}>Revoke worker</button>}
  </li>)}</ul>
 </div>
}
