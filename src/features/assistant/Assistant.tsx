import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import {ExternalDraft} from '../ai/ExternalDraft'
import type { Project } from '../studio/data'
import { destinationLink, emptyPlan, handoffLabels, tasks, validatePlan, type Plan, type Target } from './plan'

type Chat={id:string;title:string;project_id:string|null}
type Message={id:string;role:'user'|'assistant';content:string}
type Revision={id:string;version_no:number;plan:Plan}
type Offer={price_id:string;credits:number;model_key:string;languages?:string[]}
type Research={id:string;topic:string;version_no:number;project_id:string|null}
type Job={id:string;status:string}
type Execution={mode:string;stage:string;inputTokens:number|null;outputTokens:number|null}
type Workflow={id:string;template_key:string;budget:number;plan_hash:string}
type Handoff={plan_id:string;target:Target;destination_id:string}
const statuses:Record<string,string>={queued:'Queued',processing:'Processing',completed:'Draft available',failed:'Failed',cancelled:'Cancelled'}

export function Assistant({client,brandId,projects}:{client:SupabaseClient;brandId:string;projects:Project[]}) {
  const [params]=useSearchParams()
  const pinnedProject=params.get('project')??''
  const factoryEpisode=params.get('episode')??''
  const pinnedResearch=params.get('research')??''
  const [factoryScript,setFactoryScript]=useState('')
  const [scriptOptions,setScriptOptions]=useState<{job_id:string;body:string;reviewed_at:string}[]>([])
  useEffect(()=>{
    if(!factoryEpisode)return
    const abort=new AbortController()
    void client.rpc('cfa_factory_text_status',{p_brand:brandId,p_episode:factoryEpisode}).abortSignal(abort.signal)
      .then(({data,error})=>{
        if(!abort.signal.aborted&&!error&&Array.isArray(data))
          setScriptOptions(data.filter((row)=>row.task==='script'&&row.reviewed_at&&row.body))
      })
    return ()=>abort.abort()
  },[client,brandId,factoryEpisode])
  const [chats,setChats]=useState<Chat[]|null>(null)
  const [chatId,setChatId]=useState(params.get('conversation')??'')
  const [title,setTitle]=useState('')
  const [project,setProject]=useState(()=>projects.some((row)=>row.id===pinnedProject&&!row.archived_at)?pinnedProject:'')
  const [messages,setMessages]=useState<Message[]>([])
  const [plans,setPlans]=useState<Revision[]>([])
  const [offers,setOffers]=useState<Offer[]>([])
  const [research,setResearch]=useState<Research[]>([])
  const [workflowOptions,setWorkflowOptions]=useState<Workflow[]>([])
  const [workflowId,setWorkflowId]=useState('')
  const [job,setJob]=useState<Job|null>(null)
  const [execution,setExecution]=useState<(Execution&{id:string})|null>(null)
  const [kind,setKind]=useState('script')
  const [language,setLanguage]=useState('en')
  const [prompt,setPrompt]=useState('')
  const [researchId,setResearchId]=useState(pinnedResearch)
  const [price,setPrice]=useState('')
  const [approved,setApproved]=useState(false)
  const [plan,setPlan]=useState<Plan>(emptyPlan)
  const [source,setSource]=useState('')
  const [saved,setSaved]=useState<string|null>(null)
  const [target,setTarget]=useState<Target>('storyboard')
  const [handoffs,setHandoffs]=useState<Handoff[]>([])
  const [destination,setDestination]=useState('')
  const [revision,setRevision]=useState(0)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [status,setStatus]=useState('')
  const requests=useRef<Record<string,{key:string;id:string}>>({})
  const chat=chats?.find((item)=>item.id===chatId)
  const applicableOffers=offers.filter((item)=>Array.isArray(item.languages)&&item.languages.includes(language))
  const workflow=workflowId?workflowOptions.find((item)=>item.id===workflowId):undefined
  const offer=applicableOffers.find((item)=>item.price_id===price)
  const contextualResearch=research.filter((item)=>!item.project_id||item.project_id===chat?.project_id)
  const active=projects.filter((row)=>!row.archived_at)

  useEffect(()=>{
    const controller=new AbortController()
    void Promise.all([
      client.from('conversations').select('id,title,project_id').eq('brand_id',brandId).order('created_at',{ascending:false})
        .limit(100).abortSignal(controller.signal).overrideTypes<Chat[],{merge:false}>(),
      client.rpc('cfa_assistant_offers',{p_brand:brandId}).abortSignal(controller.signal),
      client.from('research_briefs').select('id,topic,version_no,project_id').eq('brand_id',brandId)
        .order('created_at',{ascending:false}).limit(100).abortSignal(controller.signal).overrideTypes<Research[],{merge:false}>(),
    ]).then(([conversations,pricing,briefs])=>{
      if(controller.signal.aborted)return
      if(conversations.error){setError('Could not load conversations. Verify the Assistant migration.');return}
      setChats(conversations.data)
      setOffers(Array.isArray(pricing.data)?pricing.data as Offer[]:[])
      setResearch(briefs.data??[])
    },()=>{if(!controller.signal.aborted)setError('Could not load Assistant.')})
    return ()=>controller.abort()
  },[brandId,client,revision])

  useEffect(()=>{
    if(!chatId)return
    const controller=new AbortController()
    void Promise.all([
      client.from('conversation_messages').select('id,role,content').eq('brand_id',brandId).eq('conversation_id',chatId)
        .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100).abortSignal(controller.signal)
        .overrideTypes<Message[],{merge:false}>(),
      client.from('production_plans').select('id,version_no,plan').eq('brand_id',brandId).eq('conversation_id',chatId)
        .order('version_no',{ascending:false}).limit(50).abortSignal(controller.signal).overrideTypes<Revision[],{merge:false}>(),
      client.rpc('cfa_assistant_jobs',{p_brand:brandId,p_conversation:chatId}).abortSignal(controller.signal),
    ]).then(([history,versions,state])=>{
      if(controller.signal.aborted)return
      if(history.error||versions.error){setError('Could not load the selected conversation.');return}
      setMessages(history.data.toReversed())
      setPlans(versions.data)
      setJob(Array.isArray(state.data) ? state.data[0] as Job ?? null : null)
    },()=>{if(!controller.signal.aborted)setError('Could not load the selected conversation.')})
    return ()=>controller.abort()
  },[brandId,chatId,client,revision])

  useEffect(()=>{
    if(!saved)return
    const controller=new AbortController()
    void client.from('assistant_handoffs').select('plan_id,target,destination_id').eq('brand_id',brandId).eq('plan_id',saved)
      .abortSignal(controller.signal).overrideTypes<Handoff[],{merge:false}>().then(({data,error})=>{
        if(!controller.signal.aborted&&!error)setHandoffs(data)
      })
    return()=>controller.abort()
  },[brandId,client,revision,saved])

  function identifier(slot:string,key:string) {
    const prior=requests.current[slot]
    if(prior?.key===key)return prior.id
    return (requests.current[slot]={key,id:crypto.randomUUID()}).id
  }

  async function run(action:()=>Promise<void>,message:string) {
    setBusy(true);setError('');setStatus('')
    try{await action();setStatus(message);setRevision((value)=>value+1)}
    catch(failure){
      const code=(failure as {code?:string}|null)?.code
      setError(code==='42501'?'Your role does not allow this action.'
        :code==='P0001'?'The workspace does not have enough available credits.'
          :code==='22023'?'Check the selected project, supported language, verified offer and draft fields.'
            :failure instanceof Error?failure.message:'Could not confirm this request. Retry with the same inputs.')
    } finally{setBusy(false)}
  }

  function select(id:string) {
    setWorkflowId('')
    setChatId(id);setMessages([]);setPlans([]);setPlan(emptyPlan);setSource('');setSaved(null)
    setJob(null);setPrompt('');setResearchId(pinnedResearch);setApproved(false);setDestination('')
  }

  function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run(async()=>{
      const id=identifier('chat',JSON.stringify([title,project]))
      const result=await client.rpc('cfa_create_conversation',{p_brand:brandId,p_project:project||null,p_id:id,p_title:title})
      if(result.error)throw result.error
      select(id);setTitle('')
      delete requests.current.chat
    },'Conversation saved.')
  }

  useEffect(()=>{
    if(!chatId)return
    const abort=new AbortController()
    void client.rpc('cfa_workflow_assistant_options',{p_brand:brandId,p_conversation:chatId}).abortSignal(abort.signal).then(({data,error})=>{
      if(!abort.signal.aborted)setWorkflowOptions(!error&&Array.isArray(data)?data:[])
    })
    return ()=>abort.abort()
  },[client,brandId,chatId,revision])

  useEffect(()=>{
    if(!job)return
    const abort=new AbortController()
    void client.rpc('cfa_ai_text_status',{p_brand:brandId,p_job:job.id}).abortSignal(abort.signal).then(({data,error})=>{
      if(!abort.signal.aborted)setExecution(!error&&data?{...data,id:job.id}:null)
    })
    return ()=>abort.abort()
  },[client,brandId,job])

  function saveNote() {
    if(!chatId||!prompt.trim())return
    void run(async()=>{
      const id=identifier('note',JSON.stringify([chatId,prompt]))
      const {error}=await client.rpc('cfa_save_assistant_note',{p_brand:brandId,p_conversation:chatId,p_id:id,p_text:prompt})
      if(error)throw error
      setPrompt('');setApproved(false)
      delete requests.current.note
    },'Note saved.')
  }

  function submit() {
    if((factoryEpisode&&kind==='scenes'&&!factoryScript)||kind==='translation'||!chat?.project_id||!offer||!approved||!prompt.trim()||((workflowId||factoryEpisode)&&(!workflow||!['script','scenes'].includes(kind))))return
    const context=contextualResearch.some((row)=>row.id===researchId)?researchId:null
    void run(async()=>{
      const id=identifier('request',JSON.stringify([chatId,prompt,kind,language,context,offer.price_id,offer.credits,workflow?.id,workflow?.plan_hash,factoryScript]))
      const {data,error}=await client.rpc(factoryEpisode?'cfa_factory_submit_text':workflow?'cfa_submit_workflow_assistant':'cfa_submit_assistant',{
        p_brand:brandId,p_conversation:chatId,p_request:id,p_prompt:prompt,p_format:kind,p_language:language,
        ...(factoryEpisode?{p_episode:factoryEpisode,p_mode:'managed',p_script_job:kind==='scenes'?factoryScript:null}:{p_research:context}),p_price:offer.price_id,p_credits:offer.credits,
        ...(workflow?{p_workflow:workflow.id,p_plan_hash:workflow.plan_hash}:{}),
      })
      if(error)throw error
      setJob({id:String(data),status:'queued'});setPrompt('');setApproved(false)
      delete requests.current.request
    },'Request queued. Refresh for worker results.')
  }

  function change(patch:Partial<Plan>) {
    setPlan({...plan,...patch});setSaved(null);setDestination('')
  }

  function savePlan(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run(async()=>{
      const payload={...validatePlan(plan),language:plan.language??language,format:plan.format??kind}
      const id=identifier('draft',JSON.stringify([chatId,source,payload]))
      const {error}=await client.rpc('cfa_save_assistant_plan',{
        p_brand:brandId,p_conversation:chatId,p_id:id,p_base:source||null,p_plan:payload,
      })
      if(error)throw error
      setSaved(id);setSource(id)
      delete requests.current.draft
    },'Saved a new draft version.')
  }

  function handoff() {
    if(!saved||(!chat?.project_id&&target!=='planner')||!window.confirm('Create a separate draft or idea in the selected destination?'))return
    void run(async()=>{
      const {data,error}=await client.rpc('cfa_handoff_assistant_plan',{p_brand:brandId,p_plan:saved,p_target:target})
      if(error)throw error
      setDestination(String(data))
    },'Handoff saved. Open the destination to review it.')
  }

  const refresh=()=>{setError('');setRevision((value)=>value+1)}
  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-4"><h1>AI Assistant</h1>
      <button className="studio-secondary" disabled={busy} onClick={refresh}>Refresh conversation</button></header>
    {error&&<p className="studio-panel" role="alert">{error}</p>}
    {status&&<p role="status">{status}</p>}
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="studio-panel grid gap-4">
        <h2>Conversations</h2>
        <form className="grid gap-2" onSubmit={create}>
          <label>Conversation title<input required maxLength={120} value={title} onChange={(e)=>setTitle(e.target.value)} /></label>
          <label>Conversation project<select value={project} onChange={(e)=>setProject(e.target.value)}>
            <option value="">Brand only</option>{active.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
          <button className="studio-primary" disabled={busy}>New conversation</button>
        </form>
        {!chats&&!error&&<p role="status" className="text-sm text-muted">Loading conversations…</p>}
        {chats?.length===0&&<p className="text-sm text-muted">No saved conversations.</p>}
        {chats?.map((item)=><button key={item.id} className={item.id===chatId?'studio-primary break-all':'studio-secondary break-all'}
          aria-pressed={item.id===chatId} disabled={busy} onClick={()=>select(item.id)}>{item.title}</button>)}
      </aside>
      {!chat?<section className="studio-panel text-muted">Select or create a conversation.</section>:<div className="grid min-w-0 gap-4">
        <section className="studio-panel grid gap-4">
          <div><h2>{chat.title}</h2><p className="text-sm text-muted">{active.find((item)=>item.id===chat.project_id)?.name??'Brand conversation'}</p></div>
          {messages.length===0&&<p className="text-sm text-muted">No messages yet.</p>}
          <ol className="grid gap-2">{messages.map((message)=><li key={message.id} className="break-words rounded-card bg-raised p-3">
            <p className="text-xs font-semibold text-accent">{message.role==='user'?'You':'Assistant draft'}</p>
            <p className="whitespace-pre-wrap">{message.content}</p>
          </li>)}</ol>
          <fieldset disabled={busy} className="grid gap-3">
            <label>Message<textarea aria-label="Message" rows={4} maxLength={6000} value={prompt} onChange={(e)=>{
              setPrompt(e.target.value);setApproved(false)
            }} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Draft task<select value={kind} onChange={(e)=>{setKind(e.target.value);setApproved(false)}}>
                {Object.entries({...tasks,translation:'Translation draft (local or BYOK)'}).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
              <label>Output language code<input maxLength={30} value={language} onChange={(e)=>{setLanguage(e.target.value);setApproved(false)}} /></label>
            </div>
            <label>Research context<select value={contextualResearch.some((row)=>row.id===researchId)?researchId:''} onChange={(e)=>{setResearchId(e.target.value);setApproved(false)}}>
              <option value="">None</option>
              {contextualResearch.map((item)=><option key={item.id} value={item.id}>
                {item.topic} · v{item.version_no}</option>)}
            </select></label>
            {chat.project_id&&applicableOffers.length>0?<label>Verified model and price<select value={offer?.price_id??''} onChange={(e)=>{
              setPrice(e.target.value);setApproved(false)
            }}><option value="">Choose an offer</option>{applicableOffers.map((item)=><option key={item.price_id} value={item.price_id}>
              {item.model_key} · {item.credits} credits</option>)}</select></label>
              :<p className="text-sm text-muted">{chat.project_id?'No verified Assistant offers are available for this language.':'Link a project in a new conversation to request paid AI.'}</p>}
            {(workflowOptions.length>0||workflowId)&&<label>Attribute platform spend<select value={workflowId}
              onChange={(event)=>{setWorkflowId(event.target.value);setApproved(false)}}>
              <option value="">Standalone request</option>
              {workflowOptions.map((item)=><option key={item.id} value={item.id}>{item.template_key} · {item.budget} credit ceiling</option>)}
            </select></label>}
            {workflowId&&!['script','scenes'].includes(kind)&&<p className="text-sm text-muted">Workflow spending supports script and scene drafts.</p>}
            {offer&&chat.project_id&&<label className="studio-option"><input type="checkbox" checked={approved}
              onChange={(e)=>setApproved(e.target.checked)} />Approve {offer.credits} credits and sending this context to OpenAI.</label>}
            <div className="flex flex-wrap gap-2">
              <button className="studio-secondary" disabled={!prompt.trim()} onClick={saveNote}>Save note</button>
              <button className="studio-primary" disabled={(factoryEpisode&&kind==='scenes'&&!factoryScript)||kind==='translation'||!prompt.trim()||!chat.project_id||!offer||!approved||Boolean((workflowId||factoryEpisode)&&(!workflow||!['script','scenes'].includes(kind)))} onClick={submit}>Approve and queue draft</button>
            </div>
          </fieldset>
          {factoryEpisode&&kind==='scenes'&&<label className="grid gap-1">Approved episode script
            <select value={factoryScript} onChange={(event)=>{setFactoryScript(event.target.value);setApproved(false)}}>
              <option value="">Select an approved script</option>{scriptOptions.map((script)=><option key={script.job_id} value={script.job_id}>
                {new Date(script.reviewed_at).toLocaleString()} · {script.body.slice(0,70)}</option>)}
            </select>
            <span className="text-sm text-muted">The selected script is included with the storyboard request.</span>
          </label>}
          {chat.project_id&&<ExternalDraft key={chat.id} client={client} brand={brandId} conversation={chat.id}
            language={language} prompt={prompt} format={kind} factoryEpisode={factoryEpisode} factoryScript={kind==='scenes'?factoryScript:undefined} blocked={busy||Boolean(factoryEpisode&&kind==='scenes'&&!factoryScript)} onQueued={refresh} />}
          {job&&<p className="text-sm text-muted" role="status">{execution?.id===job.id?
            execution.mode+' · '+execution.stage.replaceAll('_',' '):statuses[job.status]??job.status}
            {execution?.id===job.id&&execution.inputTokens!==null&&execution.outputTokens!==null&&
              ' · Reported tokens '+execution.inputTokens+' in / '+execution.outputTokens+' out'}</p>}
          {job&&execution?.id===job.id&&execution.stage==='queued'&&<button className="studio-secondary w-fit" disabled={busy}
            onClick={()=>void run(async()=>{
              const {error}=await client.rpc('cfa_ai_cancel_text',{p_brand:brandId,p_job:job.id})
              if(error)throw error
              setJob({...job,status:'cancelled'})
            },'Queued text draft cancelled.')}>Cancel queued text draft</button>}
        </section>
        <form className="studio-panel grid gap-3" onSubmit={savePlan}>
          <h2>Draft review</h2>
          <label>Saved drafts<select value={source} disabled={busy} onChange={(e)=>{
            const chosen=plans.find((item)=>item.id===e.target.value)
            setSource(chosen?.id??'');setSaved(chosen?.id??null);setPlan(chosen?.plan??emptyPlan);setDestination('')
          }}>
            <option value="">New draft</option>{plans.map((item)=><option key={item.id} value={item.id}>v{item.version_no} · {item.plan.title}</option>)}
          </select></label>
          <fieldset className="grid gap-3" disabled={busy}>
            <label>Draft title<input required maxLength={160} value={plan.title} onChange={(e)=>change({title:e.target.value})} /></label>
            <label>Draft body<textarea aria-label="Draft body" rows={5} maxLength={9000} value={plan.body} onChange={(e)=>change({body:e.target.value})} /></label>
            {plan.sections.map((part,index)=><div key={index} className="grid gap-2 rounded-card border border-line p-3">
              <label>Section {index+1} heading<input maxLength={160} value={part.heading} onChange={(e)=>change({
                sections:plan.sections.map((item,i)=>i===index?{...item,heading:e.target.value}:item),
              })} /></label>
              <label>Section {index+1} text<textarea rows={3} maxLength={2000} value={part.text} onChange={(e)=>change({
                sections:plan.sections.map((item,i)=>i===index?{...item,text:e.target.value}:item),
              })} /></label>
              <button type="button" className="studio-secondary w-fit" onClick={()=>change({sections:plan.sections.filter((_,i)=>i!==index)})}>Remove section</button>
            </div>)}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="studio-secondary" disabled={plan.sections.length>=20}
                onClick={()=>change({sections:[...plan.sections,{heading:'',text:''}]})}>Add section</button>
              <button className="studio-primary">Save draft version</button>
            </div>
          </fieldset>
        </form>
        <section className="studio-panel grid gap-3">
          <h2>Studio handoff</h2>
          <label>Destination<select value={target} disabled={busy} onChange={(e)=>{setTarget(e.target.value as Target);setDestination('')}}>
            {Object.entries(handoffLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
          <button className="studio-secondary w-fit" disabled={!saved||busy||(!chat.project_id&&target!=='planner')} onClick={handoff}>
            Create destination draft
          </button>
          {handoffs.filter((row)=>row.plan_id===saved&&Object.hasOwn(handoffLabels,row.target)&&
            (chat.project_id||row.target==='planner')).map((row)=><Link className="studio-link" key={row.target}
            to={destinationLink(row.target,chat.project_id,row.destination_id)}>{handoffLabels[row.target]} saved destination</Link>)}
          {destination&&<Link className="studio-link" to={destinationLink(target,chat.project_id,destination)}>Open saved destination</Link>}
        </section>
      </div>}
    </div>
  </div>
}
