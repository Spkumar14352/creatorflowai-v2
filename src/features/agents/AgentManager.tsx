import { useEffect,useRef,useState,type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Link, useSearchParams } from 'react-router-dom'
import { agents,agentById,templateNames,type AgentDefinition } from './registry'
import type { Project } from '../studio/data'

type Step = [role:string,title:string,dependencies:number[]]
type Template = Record<string,Step[]>
type Config = {agent_role:string;enabled:boolean;revision:number;attempt_limit:number;timeout_seconds:number}
type Run = {id:string;project_id:string;template_key:string;state:string;plan_hash:string;budget:number;initiated_by:string|null
  started_at:string|null;finished_at:string|null;plan:{objective:string;projectName:string}}
type Task = {id:string;workflow_id:string;ordinal:number;state:string;attempts:number;safe_error:string|null;artifact_hash:string|null
  task_spec:{title:string;role:string;dependsOn:number[];definitionVersion:number;promptVersion:number;configRevision:number;attemptLimit:number}
  artifact:{version:number;data:{summary:string;checklist:string[]};dependencies:{id:string;hash:string}[];
    eligibleApprovals?:{approvalId:string;exportId:string;checksum:string}[]
    research:{id:string;version_no:number}[];seo:{id:string;version_no:number}[]}|null}
type Event = {id:number;workflow_id:string|null;task_id:string|null;event:string;created_at:string}
const tabs=['Agents','Workflows','Assigned tasks','Activity','Failures'] as const
const display=(value:string)=>value.replaceAll('_',' ')
const date=(value:string|null)=>value?new Date(value).toLocaleString():'Pending'
const errors:Record<string,string>={
  checkpoint_invalid:'Review and authorize the exact plan before retrying.',
  agent_disabled:'A brand manager must enable this agent before retrying.',
  lease_expired:'The worker lease expired. Recovery is bounded by the configured attempt limit.',
  invalid_output:'The worker output failed schema validation.',
  unsupported_agent:'This worker does not provide the configured agent capability.',
  execution_failed:'The task could not validate or process its saved inputs.',
}

async function load(client:SupabaseClient,brand:string,signal:AbortSignal) {
  const [definitions,configs,runs,tasks,events]=await Promise.all([
    client.rpc('cfa_agent_templates').abortSignal(signal),
    client.from('agent_configurations').select('agent_role,enabled,revision,attempt_limit,timeout_seconds')
      .eq('brand_id',brand).abortSignal(signal).overrideTypes<Config[],{merge:false}>(),
    client.from('workflow_runs').select('id,project_id,template_key,state,plan_hash,budget,initiated_by,started_at,finished_at,plan')
      .eq('brand_id',brand).not('template_key','is',null).order('created_at',{ascending:false}).limit(25)
      .abortSignal(signal).overrideTypes<Run[],{merge:false}>(),
    client.from('agent_tasks').select('id,workflow_id,ordinal,state,attempts,safe_error,task_spec,artifact,artifact_hash')
      .eq('brand_id',brand).not('ordinal','is',null).order('created_at',{ascending:false}).order('ordinal').limit(400)
      .abortSignal(signal).overrideTypes<Task[],{merge:false}>(),
    client.from('agent_events').select('id,workflow_id,task_id,event,created_at').eq('brand_id',brand)
      .order('id',{ascending:false}).limit(50).abortSignal(signal).overrideTypes<Event[],{merge:false}>(),
  ])
  if(definitions.error||configs.error||runs.error||tasks.error||events.error)
    throw new Error('The Agent Manager data could not load. Check the Phase 5C migration and your brand access.')
  return {templates:definitions.data as Template,configs:configs.data,runs:runs.data,tasks:tasks.data,events:events.data}
}

function AgentInspector({agent,config,active,busy,save}:{agent:AgentDefinition;config?:Config;active:number;busy:boolean
  save:(enabled:boolean,attempts:number,timeout:number,revision:number)=>void}) {
  const [enabled,setEnabled]=useState(config?.enabled??agent.enabled)
  const [attempts,setAttempts]=useState(config?.attempt_limit??agent.maxAttempts)
  const [timeout,setTimeoutSeconds]=useState(config?.timeout_seconds??agent.timeoutSeconds)
  return <aside className="studio-panel grid gap-4">
    <h2>Agent inspector</h2>
    <h3>{agent.name}</h3>
    <p>{agent.description}</p>
    <dl className="grid gap-1 text-sm">
      <dt className="font-semibold">Readiness</dt><dd>{agent.readiness}</dd>
      <dt className="font-semibold">Execution</dt><dd>{agent.execution} · Version {agent.version} · Prompt {agent.promptVersion}</dd>
      <dt className="font-semibold">Provider and model</dt><dd>{agent.enabled?'Local deterministic code':'Unavailable in this orchestration release'}</dd>
      <dt className="font-semibold">Running tasks in view</dt><dd>{active}</dd>
      <dt className="font-semibold">Allowed tool</dt><dd>{agent.tools.length?'Review workflow evidence in the selected project':'No executable tools'}</dd>
      <dt className="font-semibold">Approval</dt><dd>{agent.approval}</dd>
    </dl>
    <details><summary className="cursor-pointer font-semibold">Versioned instructions</summary><p className="mt-2 text-sm">{agent.instructions}</p></details>
    {agent.enabled&&<form className="grid gap-3" onSubmit={(event)=>{event.preventDefault();save(enabled,attempts,timeout,config?.revision??1)}}>
      <h3>Execution settings</h3>
      <label className="studio-option"><input type="checkbox" checked={enabled} onChange={(event)=>setEnabled(event.target.checked)} />Enabled for this brand</label>
      <label>Attempt limit<input type="number" min={1} max={3} required value={attempts}
        onChange={(event)=>setAttempts(event.target.valueAsNumber)} /></label>
      <label>Lease timeout in seconds<input type="number" min={5} max={30} required value={timeout}
        onChange={(event)=>setTimeoutSeconds(event.target.valueAsNumber)} /></label>
      <p className="text-sm text-muted">Settings revision {config?.revision??1}. New plans capture the saved attempt and timeout limits.</p>
      <button className="studio-primary" disabled={busy}>Save agent settings</button>
    </form>}
  </aside>
}

type StoryboardChoice={id:string;version_no:number;content_hash:string}
function StoryboardCheckpoint({client,brand,task,busy,attach}:{
 client:SupabaseClient;brand:string;task:string;busy:boolean;attach:(item:StoryboardChoice)=>void
}) {
 const [choices,setChoices]=useState<StoryboardChoice[]>([])
 const [selected,setSelected]=useState('')
 useEffect(()=>{
  const request=new AbortController()
  void client.rpc('cfa_ai_storyboard_choices',{p_brand:brand,p_task:task}).abortSignal(request.signal).then(({data,error})=>{
   if(!request.signal.aborted&&!error&&Array.isArray(data))setChoices(data)
  })
  return ()=>request.abort()
 },[client,brand,task])
 const match=choices.find((item)=>item.id===selected)
 if(!choices.length)return <p className="text-sm text-muted">A brand manager can attach a reviewed storyboard from this project.</p>
 return <div className="grid gap-2">
  <label>Reviewed storyboard<select value={selected} onChange={(event)=>setSelected(event.target.value)}>
   <option value="">Choose exact version</option>
   {choices.map((item)=><option key={item.id} value={item.id}>Revision {item.version_no} · {item.content_hash.slice(0,12)}</option>)}
  </select></label>
  <button className="studio-secondary w-fit" disabled={busy||!match} onClick={()=>{if(match)attach(match)}}>Attach reviewed version</button>
 </div>
}
function TaskDetails({task,busy,retry,client,brand,attach}:{
 task:Task;busy:boolean;retry:()=>void;client:SupabaseClient;brand:string;attach:(item:StoryboardChoice)=>void
}) {
  return <aside className="studio-panel grid gap-3">
    <h2>{task.task_spec.title}</h2>
    <p>{agentById.get(task.task_spec.role)?.name} · <span className="capitalize">{display(task.state)}</span></p>
    <p className="text-sm text-muted">Attempts {task.attempts} / {task.task_spec.attemptLimit} · Agent {task.task_spec.definitionVersion} ·
      Prompt {task.task_spec.promptVersion} · Settings {task.task_spec.configRevision}</p>
    <p className="text-sm">Dependencies {task.task_spec.dependsOn.join(', ')||'None'}</p>
    {task.task_spec.title==='Reviewed storyboard'&&['pending','blocked'].includes(task.state)&&
      <StoryboardCheckpoint key={task.id} client={client} brand={brand} task={task.id} busy={busy} attach={attach} />}
    {task.safe_error&&<p role="status">{errors[task.safe_error]??'Inspect the workflow activity.'}</p>}
    {task.state==='failed'&&task.attempts<task.task_spec.attemptLimit&&<button className="studio-secondary w-fit" disabled={busy} onClick={retry}>Retry local task</button>}
    {task.task_spec.role==='analytics'&&<Link className="studio-link" to="/analytics">Open evidence and recommendations</Link>}
    {task.task_spec.role==='research'&&<Link className="studio-link" to="/research">Open Research &amp; SEO</Link>}
    {task.task_spec.role==='scriptwriter'&&<Link className="studio-link" to="/assistant">Open Assistant for a separately authorized draft</Link>}
    {task.task_spec.role==='publishing'&&<Link className="studio-link" to="/publishing">Open Social Publishing</Link>}
    {task.artifact&&<div className="grid gap-2 rounded-card bg-raised p-4">
      <h3>Validated artifact · Version {task.artifact.version}</h3>
      <p className="whitespace-pre-wrap break-words">{task.artifact.data.summary}</p>
      <ul className="list-disc space-y-1 pl-5">{task.artifact.data.checklist.map((line)=><li key={line}>{line}</li>)}</ul>
      <p className="break-all text-xs text-muted">SHA-256 {task.artifact_hash}</p>
      {task.task_spec.role==='publishing'&&<div className="grid gap-1">
        <p>Eligible YouTube export approvals at completion · {task.artifact.eligibleApprovals?.length??0}</p>
        {task.artifact.eligibleApprovals?.map((entry)=><p key={entry.approvalId} className="break-all text-xs">
          {entry.exportId} · SHA-256 {entry.checksum}
        </p>)}
      </div>}
      <details><summary className="cursor-pointer">Exact source references</summary>
        <ul className="break-all text-xs">
          {task.artifact.dependencies.map((ref)=><li key={ref.id}>{ref.id} · {ref.hash}</li>)}
          {[...task.artifact.research,...task.artifact.seo].map((ref)=><li key={ref.id}>{ref.id} · Revision {ref.version_no}</li>)}
        </ul>
      </details>
    </div>}
  </aside>
}

export function AgentManager({client,brandId,projects}:{client:SupabaseClient;brandId:string;projects:Project[]}) {
  const [tab,setTab]=useState<typeof tabs[number]>('Agents')
  const [department,setDepartment]=useState('')
  const [search,setSearch]=useState('')
  const [role,setRole]=useState(agents[0].id)
  const [snapshot,setSnapshot]=useState<Awaited<ReturnType<typeof load>>|null>(null)
  const [refresh,setRefresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [template,setTemplate]=useState('readiness')
  const [params]=useSearchParams()
  const [project,setProject]=useState(()=>{
    const pinned=params.get('project')
    return projects.some((item)=>item.id===pinned&&!item.archived_at)?pinned??'':''
  })
  const [objective,setObjective]=useState('')
  const [budget,setBudget]=useState('0')
  const [runId,setRunId]=useState('')
  const [taskId,setTaskId]=useState('')
  const [approved,setApproved]=useState('')
  const pending=useRef<{key:string;id:string}|null>(null)
  const configFor=(id:string)=>snapshot?.configs.find((entry)=>entry.agent_role===id)
  const run=snapshot?.runs.find((row)=>row.id===runId)
  const tasks=snapshot?.tasks??[]
  const runTasks=tasks.filter((task)=>task.workflow_id===runId).sort((a,b)=>a.ordinal-b.ordinal)
  const listedTasks=tab==='Failures'?tasks.filter((row)=>row.state==='failed'):runId?runTasks:tasks
  const task=listedTasks.find((row)=>row.id===taskId)
  const active=tasks.filter((row)=>row.state==='running')
  const failed=tasks.filter((row)=>row.state==='failed')
  const enabled=agents.filter((entry)=>entry.enabled&&(configFor(entry.id)?.enabled??true))
  const agent=agentById.get(role)??agents[0]
  const config=configFor(agent.id)
  useEffect(()=>{
    const controller=new AbortController()
    void load(client,brandId,controller.signal).then((data)=>{
      if(!controller.signal.aborted)setSnapshot(data)
    },(failure:Error)=>{if(!controller.signal.aborted)setError(failure.message)})
    return ()=>controller.abort()
  },[client,brandId,refresh])

  async function mutate(rpc:string,args:Record<string,unknown>,notice:string) {
    setBusy(true);setError('');setMessage('')
    try {
      const {error}=await client.rpc(rpc,{p_brand:brandId,...args})
      if(error) {
        setError(error.code==='42501'?'Your brand role cannot perform this action.':
          error.code==='40001'?'The agent settings changed. Refresh and review the current revision.':
            error.code==='54000'?'Workflow creation is rate limited. Try again later.':error.message)
        return false
      }
      setMessage(notice);setRefresh((value)=>value+1);return true
    } catch {setError('The operation could not be confirmed. Refresh before retrying.');return false}
    finally {setBusy(false)}
  }

  async function build(event:FormEvent) {
    event.preventDefault()
    const key=JSON.stringify([project,template,objective,budget])
    if(pending.current?.key!==key)pending.current={key,id:crypto.randomUUID()}
    const id=pending.current.id
    if(await mutate('cfa_agent_build',{p_id:id,p_project:project,p_template:template,p_objective:objective,p_budget:budget},'Plan saved for human authorization.')){
      pending.current=null
      setRunId(id);setApproved('');setTaskId('')
    }
  }

  async function control(action:string) {
    if(!run)return
    if((action==='cancel'||action==='revoke')&&!window.confirm(action==='cancel'?'Cancel unfinished tasks in this workflow?':'Revoke this exact plan authorization?'))return
    if(await mutate('cfa_agent_control',{p_id:run.id,p_action:action,p_hash:approved},'Workflow state updated.'))setApproved('')
  }

  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h1>AI Agent Manager</h1><p className="text-muted">Configure agents, plan workflows, and review task artifacts.</p></div>
      <div className="flex gap-2"><button className="studio-secondary" onClick={()=>{setError('');setRefresh((value)=>value+1)}}>Refresh</button>
        <button className="studio-primary" onClick={()=>setTab('Workflows')}>Plan workflow</button></div>
    </header>
    {error&&<p className="studio-panel" role="alert">{error}</p>}
    {message&&<p className="studio-panel" role="status">{message}</p>}
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {[
        ['Registered agents',agents.length],['Implemented roles',agents.filter((row)=>row.enabled).length],
        ['Enabled for brand',snapshot?enabled.length:'—'],['Running tasks',snapshot?active.length:'—'],
        ['Failed tasks',snapshot?failed.length:'—'],['Plans awaiting approval',snapshot?snapshot.runs.filter((row)=>row.state==='awaiting_approval').length:'—'],
      ].map(([label,value])=><div className="studio-panel" key={label}><dt className="text-sm text-muted">{label}</dt><dd className="text-xl font-semibold">{value}</dd></div>)}
    </dl>
    <nav className="flex flex-wrap gap-2" aria-label="Agent Manager views">
      {tabs.map((section)=><button key={section} aria-pressed={tab===section} className={tab===section?'studio-primary':'studio-secondary'}
        onClick={()=>setTab(section)}>{section}</button>)}
    </nav>
    {tab==='Agents'&&<div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="studio-panel grid gap-4">
        <h2>Agent catalog</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>Search agents<input type="search" value={search} onChange={(event)=>setSearch(event.target.value)} /></label>
          <label>Department<select value={department} onChange={(event)=>setDepartment(event.target.value)}>
            <option value="">All departments</option>{[...new Set(agents.map((row)=>row.department))].map((row)=><option key={row}>{row}</option>)}</select></label>
        </div>
        <ul className="grid gap-2 lg:grid-cols-2">
          {agents.filter((row)=>(!department||row.department===department)&&row.name.toLowerCase().includes(search.toLowerCase()))
            .map((row)=><li key={row.id}><button aria-pressed={role===row.id} onClick={()=>setRole(row.id)}
              className="grid h-full w-full cursor-pointer gap-2 rounded-card border border-line bg-raised p-4 text-left aria-pressed:border-accent">
              <strong>{row.name}</strong><span className="text-sm text-muted">{row.department} · {row.readiness}</span>
              <span className="text-sm">{row.description}</span>
              <span className="text-xs text-muted">{row.enabled?(configFor(row.id)?.enabled===false?'Disabled':'Enabled when staging worker is configured'):'Execution disabled'}</span>
            </button></li>)}
        </ul>
      </section>
      <AgentInspector key={role+'-'+(config?.revision??'default')} agent={agent} config={config}
        busy={busy||!snapshot} active={active.filter((row)=>row.task_spec.role===role).length}
        save={(enabled,attempts,timeout,revision)=>void mutate('cfa_configure_agent',
          {p_role:role,p_enabled:enabled,p_attempts:attempts,p_seconds:timeout,p_revision:revision},'Agent settings saved.')} />
    </div>}
    {tab==='Workflows'&&<div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="grid gap-4">
        <form className="studio-panel grid gap-3" onSubmit={(event)=>void build(event)}>
          <h2>Plan workflow</h2>
          <label>Template<select value={template} onChange={(event)=>setTemplate(event.target.value)}>
            {Object.entries(templateNames).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
          <label>Project<select value={project} required onChange={(event)=>setProject(event.target.value)}>
            <option value="">Choose project</option>{projects.filter((row)=>!row.archived_at).map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          <label>Production objective<textarea required maxLength={3000} value={objective} onChange={(event)=>setObjective(event.target.value)} /></label>
          <label>Maximum workflow credits<input required type="number" min="0" max="1000000" step="0.000001" value={budget}
            onChange={(event)=>setBudget(event.target.value)} /></label>
          {template==='analytics-review'&&<p className="text-sm text-muted">Synchronize a published project first. This plan captures its latest authorized channel evidence for the past 28 reporting days.</p>}
          <p className="text-sm text-muted">Executable steps use zero provider credits. Paid work must be approved separately in its studio.</p>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            {snapshot?.templates[template]?.map(([id,title,dependencies],index)=><li key={index}>{title}
              {dependencies.length>0&&' · needs '+dependencies.join(', ')}
              {!agentById.get(id)?.enabled&&' · '+(agentById.get(id)?.readiness??'unavailable')}</li>)}
          </ol>
          <button className="studio-primary w-fit" disabled={busy||!snapshot}>Save plan</button>
        </form>
        <section className="studio-panel grid gap-2">
          <h2>Workflow history</h2>
          {!snapshot?.runs.length&&<p>No saved workflows.</p>}
          {snapshot?.runs.map((row)=><button key={row.id} aria-pressed={row.id===runId} className="studio-secondary text-left"
            onClick={()=>{setRunId(row.id);setApproved('');setTaskId('')}}>
            {row.plan.projectName} · {templateNames[row.template_key]} · {display(row.state)}
          </button>)}
        </section>
      </div>
      <aside className="studio-panel grid gap-3">
        <h2>Workflow inspector</h2>
        {!run?<p>Choose a saved plan to review its dependencies and authorization.</p>:<>
          <h3>{templateNames[run.template_key]}</h3>
          <p className="whitespace-pre-wrap break-words">{run.plan.objective}</p>
          <p className="capitalize">{display(run.state)} · {runTasks.filter((row)=>row.state==='completed').length} / {runTasks.length} tasks completed</p>
          <dl className="grid gap-1 text-sm">
            <dt>Started</dt><dd>{date(run.started_at)}</dd><dt>Finished</dt><dd>{date(run.finished_at)}</dd>
            <dt>Provider usage</dt><dd>Worker steps use zero credits. Attributed Assistant requests are recorded in Billing.</dd><dt>Workflow maximum</dt><dd>{run.budget} credits</dd>
            <dt>Workflow ID</dt><dd className="break-all">{run.id}</dd><dt>Initiating user</dt><dd className="break-all">{run.initiated_by??'Unavailable'}</dd>
            <dt>Exact plan SHA-256</dt><dd className="break-all">{run.plan_hash}</dd>
          </dl>
          <ul className="grid gap-2 text-sm">{runTasks.map((row)=><li key={row.id}>
            <button className="studio-link text-left" onClick={()=>{setTaskId(row.id);setTab('Assigned tasks')}}>
              {row.ordinal}. {row.task_spec.title} · {display(row.state)}</button>
            {run.state==='awaiting_configuration'&&['pending','blocked'].includes(row.state)&&<span className="text-muted">
              {' · '+(agentById.get(row.task_spec.role)?.enabled?'Check agent settings and dependencies':agentById.get(row.task_spec.role)?.readiness)}</span>}
          </li>)}</ul>
          {['awaiting_approval','paused','awaiting_configuration'].includes(run.state)&&<>
            <label className="studio-option"><input type="checkbox" checked={approved===run.plan_hash}
              onChange={(event)=>setApproved(event.target.checked?run.plan_hash:'')} />Authorize this exact plan</label>
            <button className="studio-primary" disabled={busy||approved!==run.plan_hash}
              onClick={()=>void control('start')}>{run.started_at?'Authorize and resume':'Authorize and start'}</button>
          </>}
          <div className="flex flex-wrap gap-2">
            {['running','queued','failed','awaiting_configuration'].includes(run.state)&&
              <button className="studio-secondary" disabled={busy} onClick={()=>void control('pause')}>Pause</button>}
            {!['completed','cancelled'].includes(run.state)&&<>
              {run.started_at&&<button className="studio-secondary" disabled={busy} onClick={()=>void control('revoke')}>Revoke approval</button>}
              <button className="studio-secondary" disabled={busy} onClick={()=>void control('cancel')}>Cancel workflow</button>
            </>}
          </div>
          <Link className="studio-link" to="/approvals">Open Approval Center</Link>
        </>}
      </aside>
    </div>}
    {(tab==='Assigned tasks'||tab==='Failures')&&<div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <section className="studio-panel grid gap-2"><h2>{tab}</h2>
        {listedTasks.map((row)=><button key={row.id} className="studio-secondary text-left"
          aria-pressed={row.id===taskId} onClick={()=>setTaskId(row.id)}>{row.task_spec.title} · {display(row.state)}</button>)}
        {!listedTasks.length&&<p>No matching tasks.</p>}
      </section>
      {task&&<TaskDetails task={task} busy={busy} client={client} brand={brandId}
        attach={(choice)=>void mutate('cfa_ai_attach_storyboard',{p_task:task.id,p_storyboard:choice.id,p_content_hash:choice.content_hash},
         'Reviewed storyboard attached.')} retry={()=>void mutate('cfa_agent_retry',{p_id:task.id},'Retry scheduled.')} />}
    </div>}
    {tab==='Activity'&&<section className="studio-panel grid gap-3"><h2>Activity log</h2>
      {!snapshot?.events.length&&<p>No activity yet.</p>}
      <ul className="divide-y divide-line">{snapshot?.events.map((row)=><li key={row.id} className="grid gap-1 py-3">
        <p className="capitalize">{display(row.event)} · {date(row.created_at)}</p>
        {row.task_id&&<button className="studio-link w-fit" onClick={()=>{setRunId(row.workflow_id??'');setTaskId(row.task_id??'');setTab('Assigned tasks')}}>Inspect task</button>}
        {row.workflow_id&&<button className="studio-link w-fit" onClick={()=>{setRunId(row.workflow_id??'');setTab('Workflows')}}>Inspect workflow</button>}
      </li>)}</ul>
    </section>}
  </div>
}
