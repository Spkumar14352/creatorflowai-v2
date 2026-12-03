import {useEffect,useRef,useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'

type Options={byokRevision:number|null;models:{id:string;name:string;languages:string[]|null}[];
 workers:{id:string;label:string;model:string;seen:string|null}[]}
const formats=['ideas','script','documentary','scenes','narration','seo','plan','repurpose','translation']

export function ExternalDraft({client,brand,conversation,language,prompt,format,blocked,onQueued,factoryEpisode,factoryScript}:{
 client:SupabaseClient;brand:string;conversation:string;language:string;prompt:string;format:string;
 factoryEpisode?:string;factoryScript?:string;blocked:boolean;onQueued:()=>void
}) {
 const [options,setOptions]=useState<Options|null>(null)
 const [target,setTarget]=useState('')
 const [confirmed,setConfirmed]=useState('')
 const [status,setStatus]=useState('')
 const [busy,setBusy]=useState(false)
 const [observedAt,setObservedAt]=useState(()=>Date.now())
 const prior=useRef<{fingerprint:string;id:string}|null>(null)
 const fingerprint=JSON.stringify([target,conversation,format,language,prompt,options?.byokRevision,factoryScript])
 useEffect(()=>{
  const abort=new AbortController()
  void client.rpc('cfa_ai_execution_options',{p_brand:brand}).abortSignal(abort.signal).then(({data,error})=>{
   if(!abort.signal.aborted&&!error&&data){setOptions(data);setObservedAt(Date.now())}
  })
  return ()=>abort.abort()
 },[brand,client])
 const models=options?.byokRevision?options.models.filter((model)=>model.languages?.includes(language)):[]
 const workers=options?.workers.filter((worker)=>worker.seen&&Date.parse(worker.seen)>observedAt-300000)??[]
 if(!models.length&&!workers.length)return null
 const mode=target.startsWith('byok:')?'byok':'local'
 const selected=mode==='byok'?models.some((model)=>'byok:'+model.id===target):
  workers.some((worker)=>'local:'+worker.id===target)
 async function submit() {
  if(confirmed!==fingerprint||!selected)return
  if(prior.current?.fingerprint!==fingerprint)prior.current={fingerprint,id:crypto.randomUUID()}
  const id=prior.current.id
  setBusy(true);setStatus('')
  try {
   const result=await client.rpc(factoryEpisode?'cfa_factory_submit_text':'cfa_ai_enqueue_text',{...(factoryEpisode?{p_episode:factoryEpisode,p_script_job:factoryScript??null}:{}),p_brand:brand,p_conversation:conversation,p_request:id,
    p_prompt:prompt,p_format:format,p_language:language,p_mode:mode,p_target:target.split(':')[1],
    p_revision:mode==='byok'?options?.byokRevision:null})
   if(result.error)throw result.error
   setStatus('Draft queued. Refresh the conversation for execution status.');setConfirmed('');onQueued()
  } catch {setStatus('Could not queue this draft. Check current provider, worker and workspace authorization.')}
  finally {setBusy(false)}
 }
 return <section className="grid gap-2 border-t border-line pt-4">
  <h3>Workspace key or local model</h3>
  <label>Execution target<select value={target} onChange={(event)=>setTarget(event.target.value)} disabled={busy||blocked}>
   <option value="">Choose a target</option>
   {models.map((model)=><option key={model.id} value={'byok:'+model.id}>OpenAI BYOK · {model.name}</option>)}
   {workers.map((worker)=><option key={worker.id} value={'local:'+worker.id}>Local Ollama · {worker.label} · {worker.model}</option>)}
  </select></label>
  {selected&&<label className="studio-option"><input type="checkbox" checked={confirmed===fingerprint}
   onChange={(event)=>setConfirmed(event.target.checked?fingerprint:'')} />
   {mode==='byok'?'I authorize sending this prompt to OpenAI using the workspace key. OpenAI may charge the account directly. CreatorFlowAI uses zero platform credits in this mode.':
    'I authorize sending this prompt to the selected local worker. CreatorFlowAI uses zero platform credits in this mode.'}
  </label>}
  <p className="text-sm text-muted">These modes send the current prompt and selected task and language.</p>
  <button className="studio-secondary w-fit" disabled={blocked||busy||!selected||confirmed!==fingerprint||
    !prompt.trim()||!(factoryEpisode?['script','scenes']:formats).includes(format)} onClick={()=>void submit()}>Authorize and queue text draft</button>
  {status&&<p role="status">{status}</p>}
 </section>
}
