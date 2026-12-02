import releaseCapabilities from '../../../docs/release-capabilities.json'
import {useEffect,useState,type FormEvent} from 'react'
import {Link,NavLink,useLocation} from 'react-router-dom'
import type {SupabaseClient} from '@supabase/supabase-js'
import {agentById} from '../agents/registry'
import {adminPages,operationalDraft,plain,uuid,type Access,type Row,type Thread} from './data'
import {Messages,supportStatuses} from './Support'

type Fields={key:string;label:string;type?:'number'|'datetime-local';options?:string[];required?:boolean}[]
type Command={action:string;title:string;fields?:Fields;fixed?:Record<string,unknown>;target?:string|null}
const option=(key:string,label:string,options:string[]):Fields[number]=>({key,label,options})
const text=(key:string,label:string,required=false):Fields[number]=>({key,label,required})
const numeric=(key:string,label:string):Fields[number]=>({key,label,type:'number'})
const catalogFields:Fields=[text('name','Product name'),text('description','Description'),numeric('amount','Approved price (paise)'),
  numeric('tax','Approved included tax (paise)'),numeric('credits','Included credits'),{key:'effective',label:'Effective time',type:'datetime-local'},
  option('state','Availability',['draft','offered','retired'])]

function commands(page:string,row:Row|null):Command[] {
  if(!row) {
    if(page==='credits')return [{action:'credit_request',title:'Request credit adjustment',fields:[text('workspace','Workspace UUID',true),numeric('amount','Exact credit adjustment')]}]
    if(page==='catalog')return [{action:'catalog_revision',title:'Create first catalog version',fields:[
      text('key','Product key',true),option('kind','Product type',['pack','plan']),option('cycle','Cycle',['one_time','monthly','annual']),...catalogFields,
    ]}]
    return []
  }
  if(page==='customers')return [
    {action:'account_restriction',title:'Record restriction request'},{action:'account_restoration',title:'Record restoration request'}]
  if(page==='workspaces')return [{action:'workspace_investigation',title:'Record workspace investigation'}]
  if(page==='billing')return [{action:'payment_review',title:'Request payment reconciliation'}]
  if(page==='jobs')return [{action:'job_review',title:'Request job investigation'}]
  if(page==='models')return [
    {action:'rate_proposal',title:'Propose a rate',target:String(row.data['Model ID']),fields:[numeric('rate','Credit rate'),text('unit','Billing unit',true)]},
    ...(row.state==='catalog enabled'?[{action:'model_pause',title:'Pause new offers for this model',target:String(row.data['Model ID'])}]:[]),
  ]
  if(page==='catalog')return [{action:'catalog_revision',title:'Create a new version',fields:catalogFields}]
  if(page==='credit-requests'&&row.state==='pending')return [{action:'credit_approve',title:'Approve exact adjustment'}]
  if(page==='privacy'&&row.state!=='closed')return [{action:'privacy_review',title:'Record privacy review',fields:[option('state','Review status',['reviewing','closed'])]}]
  if(page==='alerts')return [
    ...(row.state==='resolved'?[]:[{action:'alert_update',title:'Update alert',fields:[option('state','Alert status',['acknowledged','resolved'])]}]),
    {action:'incident_create',title:'Create incident from alert',fields:[text('title','Incident title',true)]}]
  if(page==='incidents'&&row.state!=='resolved')return [{action:'incident_update',title:'Update incident',
    fixed:{revision:row.data.Revision},fields:[option('state','Incident status',['investigating','identified','mitigating','monitoring','resolved']),
      text('root','Root cause'),text('prevention','Prevention')]}]
  if(page==='feature-flags')return [{action:'configuration',title:'Change support intake',target:null,fixed:{revision:row.data.Revision},
    fields:[option('support','Allow new support tickets',['true','false'])]}]
  if(page==='settings')return [{action:'configuration',title:'Update platform settings',target:null,fixed:{revision:row.data.Revision},
    fields:[numeric('backlog','Queue backlog threshold'),text('contact','Support contact')]}]
  return []
}

type Observation = {
 scheduler:{lane:string;last_started_at:string;last_finished_at:string|null;last_outcome:string|null;elapsed_ms:number|null}[]
 generationQueued:number;oldestGeneration:string|null;generationFailures24h:number;renderQueued:number
 publishReconciliation:number;billingReconciliation:number;privateStorage:boolean;recordedAssetBytes:number
}
function ReleaseObservations({client}:{client:SupabaseClient}) {
 const [data,setData]=useState<Observation|null>(null)
 const [error,setError]=useState(false)
 const [revision,refresh]=useState(0)
 useEffect(()=>{
   const abort=new AbortController()
   void client.rpc('cfa_release_observations').abortSignal(abort.signal).then(({data,error})=>{
     if(abort.signal.aborted)return
     if(error||!data){setData(null);setError(true)}
     else {setError(false);setData(data)}
   })
   return ()=>abort.abort()
 },[client,revision])
 return <section className="studio-panel grid gap-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <h2>Release observations</h2><button className="studio-secondary" onClick={()=>refresh((value)=>value+1)}>Refresh observations</button>
   </div>
   {error?<p role="alert">Current observations are unavailable.</p>:!data?<p role="status">Loading observations…</p>:<>
     <dl className="grid gap-2 sm:grid-cols-2">{Object.entries({
       'Queued generation':data.generationQueued,'Oldest queued generation':data.oldestGeneration?new Date(data.oldestGeneration).toLocaleString():'Queue empty',
       'Generation failures in 24 hours':data.generationFailures24h,'Queued profile renders':data.renderQueued,
       'Publishing reconciliation':data.publishReconciliation,'Billing reconciliation':data.billingReconciliation,
       'Recorded verified asset bytes':data.recordedAssetBytes,'Media bucket':data.privateStorage?'Private bucket observed':'Configuration required',
     }).map(([key,value])=><div key={key}><dt className="text-sm text-muted">{key}</dt><dd>{value}</dd></div>)}</dl>
     <h3>Scheduler observations</h3>
     {data.scheduler.length?<ul className="grid gap-1 text-sm">{data.scheduler.map((row)=><li key={row.lane}>
       {row.lane} · {row.last_outcome??'Awaiting result'}{row.elapsed_ms===null?'':' · '+row.elapsed_ms+' ms'}
       {row.last_finished_at?' · '+new Date(row.last_finished_at).toLocaleString():''}
     </li>)}</ul>:<p className="text-sm text-muted">Configuration required. No scheduler observations recorded.</p>}
    </>}
   <p className="text-sm text-muted">Hosted Auth, provider credentials, off-site backups and staging release checks require acceptance evidence.</p>
 </section>
}

type BetaSummary = {mode: string; environment: string; approvedTesters: number; projectLimit: number | null}

function BetaReadiness({client}:{client:SupabaseClient}) {
 const [data,setData]=useState<BetaSummary|null>(null)
 const [error,setError]=useState(false)
 useEffect(()=>{
   const abort=new AbortController()
   void client.rpc('cfa_release_control_summary').abortSignal(abort.signal).then(({data,error})=>{
     if(abort.signal.aborted)return
     setError(Boolean(error||!data))
     if(data&&!error)setData(data)
   })
   return ()=>abort.abort()
 },[client])
 return <section className="studio-panel grid gap-3">
   <h2>Beta access controls</h2>
   {error?<p role="alert">Release controls could not be verified.</p>:!data?<p role="status">Checking release controls…</p>:
   <dl className="grid gap-2 sm:grid-cols-2">{Object.entries({
     'Database configuration':data.environment,'Access mode':data.mode.replaceAll('_',' '),
     'Eligible testers':data.approvedTesters,'Active projects per workspace':data.projectLimit??'No beta-specific limit configured',
   }).map(([name,value])=><div key={name}><dt className="text-sm text-muted">{name}</dt><dd>{value}</dd></div>)}</dl>}
   <h3>Hosted acceptance</h3>
   <p>Private beta, public beta and commercial launch require hosted evidence and owner approval.</p>
   <ul className="grid gap-2 text-sm">
     {releaseCapabilities.map((capability)=><li key={capability.id}>
       <strong>{capability.name}</strong> · {capability.hostedVerification} · {capability.approvedAvailability}
       <p className="text-muted">{capability.blocker}</p>
     </li>)}
   </ul>
 </section>
}

function Readiness({client}:{client:SupabaseClient}) {
  const [checks,setChecks]=useState<Record<string,string>|null>(null)
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_security_readiness').abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error)setFailed(true)
      else setChecks(data as Record<string,string>)
    })
    return ()=>abort.abort()
  },[client])
  return <section className="studio-panel grid gap-3"><h2>Security readiness</h2>
    {failed?<p role="alert">Current database checks are unavailable.</p>:!checks?<p role="status">Checking database observations…</p>:
      <dl className="grid gap-2 sm:grid-cols-2">{Object.entries(checks).map(([label,value])=><div key={label}>
        <dt className="text-sm text-muted">{label}</dt><dd>{value}</dd></div>)}</dl>}
  </section>
}

function OutcomeChart({metrics}:{metrics:Record<string,unknown>}) {
  const completed=metrics['Completed jobs']
  const failed=metrics['Failed jobs']
  if(typeof completed!=='number'||typeof failed!=='number'||completed+failed===0)return null
  const scale=completed+failed
  return <figure className="studio-panel grid gap-2">
    <figcaption className="font-semibold">Recorded production outcomes</figcaption>
    <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full bg-raised">
      <div className="bg-accent" style={{width:completed/scale*100+'%'}} />
      <div className="bg-amber-500" style={{width:failed/scale*100+'%'}} />
    </div>
    <p className="text-sm text-muted">{completed} completed · {failed} failed</p>
  </figure>
}

function StepUp({client,refresh}:{client:SupabaseClient;refresh:()=>void}) {
  const [factors,setFactors]=useState<{id:string;name:string}[]>([])
  const [selected,setSelected]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    void client.auth.mfa.listFactors().then(({data,error})=>{
      if(!active||error)return
      const list=data.totp.filter((item)=>item.status==='verified').map((item)=>({id:item.id,name:item.friendly_name??'Authenticator'}))
      setFactors(list);setSelected(list[0]?.id??'')
    },()=>{})
    return ()=>{active=false}
  },[client])
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code=String(new FormData(event.currentTarget).get('code'))
    if(!selected||!/^[0-9]{6}$/.test(code))return
    setBusy(true);setError('')
    try {
      const {error}=await client.auth.mfa.challengeAndVerify({factorId:selected,code})
      if(error)throw error
      refresh()
    } catch {setError('The authenticator code could not be verified.')}
    finally {setBusy(false)}
  }
  return <section className="studio-panel grid gap-3">
    <h2>Administration authentication</h2>
    <p>A platform assignment and an MFA session are required. Mutations require a verified factor within the last 15 minutes.</p>
    {factors.length>0?<form className="grid gap-2 sm:grid-cols-3" onSubmit={(event)=>void submit(event)}>
      <label>Verified authenticator<select value={selected} onChange={(event)=>setSelected(event.target.value)}>
        {factors.map((factor)=><option key={factor.id} value={factor.id}>{factor.name}</option>)}</select></label>
      <label>Authenticator code<input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" /></label>
      <button className="studio-primary self-end" disabled={busy}>Verify factor</button>
    </form>:<p>No verified TOTP factor is available in this session. Follow the authorized operator setup.</p>}
    {error&&<p role="alert">{error}</p>}
  </section>
}

function ActionForm({command,row,client,done}:{command:Command;row:Row|null;client:SupabaseClient;done:()=>void}) {
  const [error,setError]=useState('')
  const [output,setOutput]=useState<Record<string,unknown>|null>(null)
  const [busy,setBusy]=useState(false)
  const [id,setId]=useState(()=>crypto.randomUUID())
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values=new FormData(event.currentTarget)
    const data:Record<string,unknown>={...command.fixed}
    for(const field of command.fields??[]) {
      const value=String(values.get(field.key)??'').trim()
      if(!value||field.key==='workspace')continue
      data[field.key]=field.key==='support'?value==='true':field.type==='datetime-local'?new Date(value).toISOString():value
    }
    const target=command.action==='credit_request'?String(values.get('workspace')??'').trim():command.target===undefined?row?.ref??null:command.target
    if(target!==null&&!uuid.test(target)){setError('Enter a valid target identifier.');return}
    if(!window.confirm(command.title+'?'))return
    setError('');setOutput(null);setBusy(true)
    try {
      const {data:record,error}=await client.rpc('cfa_platform_action',{p_action:command.action,p_target:target,p_id:id,
        p_reason:values.get('reason'),p_data:data})
      if(error)throw error
      setOutput(record as Record<string,unknown>)
      setId(crypto.randomUUID());done()
    } catch(failure) {
      const error=failure as {code?:string}
      setError(error.code==='42501'?'Permission, a different approver, or recent MFA is required.':
        error.code==='23505'?'This request conflicts with an existing record. Refresh before retrying.':
        error.code==='40001'?'Revision changed. Refresh and review the current record.':'The action could not be confirmed. Check the selected state and inputs.')
    } finally {setBusy(false)}
  }
  return <form className="rounded-card border border-line p-4 grid gap-3" onSubmit={(event)=>void submit(event)}>
    <h3>{command.title}</h3>
    <div className="grid gap-3 sm:grid-cols-2">{command.fields?.map((field)=><label key={field.key}>{field.label}
      {field.options?<select name={field.key}>{field.options.map((item)=><option key={item}>{item}</option>)}</select>:
        <input name={field.key} type={field.type??'text'} step={field.type==='number'?'any':undefined} required={field.required} maxLength={500} />}
    </label>)}</div>
    <label>Reason<textarea name="reason" required minLength={8} maxLength={500} /></label>
    <p className="text-xs text-muted">The action and reason are audited. Keep secrets and unrelated customer data out of reasons.</p>
    <button className="studio-primary w-fit" disabled={busy}>{command.title}</button>
    {error&&<p role="alert">{error}</p>}
    {output&&<p role="status" className="break-words">Saved · {Object.entries(output).map(([key,value])=>key+' '+plain(value)).join(' · ')}</p>}
  </form>
}

function StaffSupport({client,row,recent,done}:{client:SupabaseClient;row:Row;recent:boolean;done:()=>void}) {
  const [thread,setThread]=useState<Thread|null>(null)
  const [purpose,setPurpose]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  async function read(reason:string) {
    const {data,error}=await client.rpc('cfa_support_thread',{p_ticket:row.ref,p_reason:reason})
    if(error)throw error
    setThread(data as Thread)
  }
  async function inspect(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setNotice('')
    try {await read(purpose)} catch {setNotice('Could not open this ticket.')}
    finally {setBusy(false)}
  }
  async function reply(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setNotice('')
    const values=new FormData(event.currentTarget)
    try {
      const {error}=await client.rpc('cfa_support_reply',{p_ticket:row.ref,p_id:crypto.randomUUID(),
        p_body:values.get('body'),p_internal:values.get('audience')==='internal',p_status:values.get('status')||null,
        p_priority:values.get('priority')||null,p_revision:thread?.revision,p_reason:purpose})
      if(error)throw error
      await read(purpose);setNotice('Reply or note recorded.');done()
    } catch {setNotice('Ticket update could not be confirmed. Check revision and MFA.')}
    finally {setBusy(false)}
  }
  return <section className="grid gap-3">
    <form className="grid gap-2" onSubmit={(event)=>void inspect(event)}>
      <label>Investigation reason<input required minLength={8} maxLength={500} value={purpose} onChange={(event)=>setPurpose(event.target.value)} /></label>
      <button className="studio-secondary w-fit" disabled={busy}>Open audited thread</button>
    </form>
    {thread&&<Messages thread={thread} />}
    {thread&&recent&&thread.status!=='closed'&&<form className="grid gap-2" onSubmit={(event)=>void reply(event)}>
      <label>Audience<select name="audience"><option value="internal">Internal note</option><option value="customer">Customer reply</option></select></label>
      <label>New status<select name="status"><option value="">Keep current</option>{supportStatuses.map((item)=><option key={item}>{item}</option>)}</select></label>
      <label>Priority<select name="priority"><option value="">Keep current</option>{['low','normal','high','urgent'].map((item)=><option key={item}>{item}</option>)}</select></label>
      <label>Message<textarea name="body" required maxLength={5000} /></label>
      <button className="studio-primary w-fit" disabled={busy}>Record message</button>
    </form>}
    {notice&&<p role="status">{notice}</p>}
  </section>
}

function OperationsDraft({client,modules}:{client:SupabaseClient;modules:string[]}) {
  const [report,setReport]=useState<ReturnType<typeof operationalDraft>>(null)
  const [label,setLabel]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const tools=[['monitoring','workers'],['triage','incidents'],['budget-controller','credits'],['support','support'],['maintenance','jobs']] as const
  async function run(role:string,source:string) {
    setBusy(true);setError('');setReport(null)
    try {
      const {data,error}=await client.rpc('cfa_platform_list',{p_module:source})
      if(error)throw error
      setLabel(agentById.get(role)?.name??role)
      setReport(operationalDraft(role,data as Row[]))
    } catch {setError('Authorized operational source unavailable.')}
    finally {setBusy(false)}
  }
  return <section className="studio-panel grid gap-3">
    <h2>Operational review drafts</h2>
    <p className="text-sm text-muted">These deterministic summaries use the existing agent registry and scoped records. Drafts have no provider cost and take no actions.</p>
    <div className="flex flex-wrap gap-2">{tools.filter(([,source])=>modules.includes(source)).map(([role,source])=><button
      className="studio-secondary" key={role} disabled={busy} onClick={()=>void run(role,source)}>{agentById.get(role)?.name}</button>)}</div>
    {report&&<div className="grid gap-2 rounded-card bg-raised p-3"><h3>{label}</h3><p>{report.summary}</p><p>{report.next}</p></div>}
    {error&&<p role="alert">{error}</p>}
    <p className="text-sm text-muted">Drafts cannot send a reply, change a job, modify code, or run commands.</p>
  </section>
}

export function Admin({client}:{client:SupabaseClient}) {
  const location=useLocation()
  const path=location.pathname.split('/')[2]??'overview'
  const page=path==='credit-requests'?'credits':path==='alerts'?'incidents':path==='requests'?'overview':path
  const [access,setAccess]=useState<Access|null>(null)
  const [authRevision,refreshAuth]=useState(0)
  const [dataRevision,refreshData]=useState(0)
  const [filter,setFilter]=useState({query:'',status:'',scope:'',days:0})
  const [offset,setOffset]=useState(0)
  const [data,setData]=useState<{key:string;rows?:Row[];metrics?:Record<string,unknown>}|null>(null)
  const [selected,setSelected]=useState('')
  const [error,setError]=useState('')
  const resourceKey=JSON.stringify([path,filter,offset])
  const visible=access?.modules.includes(page)
  const current=data?.key===resourceKey?data:null
  const rows=current?.rows??[]
  const item=rows.find((row)=>row.ref===selected)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_platform_access').abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error){setAccess(null);setError('Platform access could not be confirmed.')}
      else setAccess(data as Access)
    })
    return ()=>abort.abort()
  },[client,authRevision])
  useEffect(()=>{
    const timer=window.setInterval(()=>refreshAuth((n)=>n+1),60000)
    return ()=>window.clearInterval(timer)
  },[])
  useEffect(()=>{
    if(!visible)return
    const abort=new AbortController()
    const params=path==='overview'?{p_days:filter.days||28}:{p_module:path,p_query:filter.query||null,p_state:filter.status||null,
      p_scope:uuid.test(filter.scope)?filter.scope:null,p_days:filter.days||null,p_offset:offset}
    void client.rpc(path==='overview'?'cfa_platform_overview':'cfa_platform_list',params).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error)setError('This view could not be loaded with your current permissions or filters.')
      else setData(path==='overview'?{key:resourceKey,metrics:data as Record<string,unknown>}:{key:resourceKey,rows:data as Row[]})
    })
    return ()=>abort.abort()
  },[client,visible,path,filter,offset,dataRevision,resourceKey])
  const reload=()=>{setError('');refreshData((n)=>n+1)}
  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-sm text-muted">CreatorFlowAI V2</p><h1>Platform Administration</h1></div>
      <Link className="studio-secondary" to="/dashboard">Back to creator workspace</Link>
    </header>
    {error&&<p className="studio-panel" role="alert">{error}</p>}
    {!access&&!error&&<p role="status">Verifying platform access…</p>}
    {access&&!access.role&&<><p className="studio-panel" role="alert">Platform administration access denied.</p>
      <StepUp client={client} refresh={()=>refreshAuth((n)=>n+1)} /></>}
    {access?.role&&<div className="grid min-w-0 items-start gap-4 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <nav aria-label="Administration" className="studio-panel flex flex-wrap gap-2 lg:flex-col">
        <p className="w-full text-sm text-muted">{access.role} administrator</p>
        {access.modules.map((module)=><NavLink end key={module} className="studio-nav" to={module==='overview'?'/admin':'/admin/'+module}
          onClick={()=>{setFilter({query:'',status:'',scope:'',days:0});setSelected('');setOffset(0);setError('')}}>{adminPages[module]}</NavLink>)}
      </nav>
      <section aria-label="Admin records" className="grid min-w-0 gap-4">
        {!access.recent&&<StepUp client={client} refresh={()=>refreshAuth((n)=>n+1)} />}
        {!visible?<section className="studio-panel" role="alert">Your role does not have access to this module.</section>:<>
          <section className="studio-panel grid gap-3">
            <h2>{path==='alerts'?'Operational alerts':path==='credit-requests'?'Credit approvals':path==='requests'?'Operator requests':adminPages[page]}</h2>
            <form className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(event)=>{
              event.preventDefault();setError('');setSelected('');setOffset(0)
              const fields=new FormData(event.currentTarget)
              setFilter({query:String(fields.get('query')??''),status:String(fields.get('status')??''),scope:String(fields.get('scope')??''),
                days:Number(fields.get('days')??0)})
            }} key={path}>
              {path!=='overview'&&<>
                <label>Search records<input name="query" type="search" maxLength={100} /></label>
                <label>Exact status<input name="status" maxLength={50} /></label>
                <label>Scope UUID<input name="scope" pattern="[0-9A-Fa-f-]{36}" maxLength={36} /></label>
              </>}
              <label>Reporting window<select name="days"><option value="0">{path==='overview'?'Last 28 days':'All recorded dates'}</option>
                {[7,28,90].map((day)=><option value={day} key={day}>Last {day} days</option>)}</select></label>
              <button className="studio-primary self-end">Apply filters</button>
            </form>
            <div className="flex flex-wrap items-center gap-3">
              <button className="studio-secondary" onClick={reload}>Refresh records</button>
              {page==='credits'&&<Link className="studio-link" to={path==='credits'?'/admin/credit-requests':'/admin/credits'}>Open {path==='credits'?'credit approvals':'credit accounts'}</Link>}
              {page==='incidents'&&<Link className="studio-link" to={path==='alerts'?'/admin/incidents':'/admin/alerts'}>Open {path==='alerts'?'incidents':'alerts'}</Link>}
              {['audit','customers','billing','jobs','models'].includes(page)&&<Link className="studio-link" to={path==='requests'?'/admin/audit':'/admin/requests'}>Open {path==='requests'?'audit log':'operator requests'}</Link>}
            </div>
          </section>
          {!current&&!error&&<p role="status">Loading authorized records…</p>}
          {path==='overview'&&current?.metrics&&<>
            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(current.metrics).map(([label,value])=>
              <div className="studio-panel" key={label}><dt className="text-sm text-muted">{label}</dt><dd className="text-xl font-semibold">{plain(value)}</dd></div>)}</dl>
            <OutcomeChart metrics={current.metrics} />
            <p className="text-sm text-muted">Current balances and queues are point-in-time totals. Active-user activity, commercial revenue and recurring metrics are unavailable.</p>
          </>}
          {path==='security'&&<><Readiness client={client} /><BetaReadiness client={client} /><ReleaseObservations client={client} /></>}
          {path==='agents'&&<OperationsDraft client={client} modules={access.modules} />}
          {current?.rows&&<section className="studio-panel grid min-w-0 gap-3">
            {!rows.length?<p>No matching records.</p>:<div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm"><thead><tr className="border-b border-line">
                <th className="p-2">Record</th><th className="p-2">Status</th><th className="p-2">Date</th>
              </tr></thead><tbody>{rows.map((row,index)=><tr key={row.ref+'-'+index} className="border-b border-line">
                <td className="max-w-64 break-all p-2"><button className="studio-link text-left" onClick={()=>setSelected(row.ref)}>
                  {plain(row.data.Name??row.data.Subject??row.data.Product??row.data.Title??row.ref)}
                </button></td><td className="p-2">{row.state.replaceAll('_',' ')}</td><td className="p-2">{row.stamp?new Date(row.stamp).toLocaleString():'Unavailable'}</td>
              </tr>)}</tbody></table>
            </div>}
            <div className="flex gap-2"><button className="studio-secondary" disabled={offset<25} onClick={()=>{setOffset(offset-25);setSelected('')}}>Previous</button>
              <button className="studio-secondary" disabled={rows.length!==25} onClick={()=>{setOffset(offset+25);setSelected('')}}>Next</button></div>
          </section>}
          {item&&<section className="studio-panel grid min-w-0 gap-3">
            <h2>Record details</h2><p className="break-all text-sm">{item.ref}{item.scope&&' · '+item.scope}</p>
            <dl className="grid gap-2 sm:grid-cols-2">{Object.entries(item.data).map(([label,value])=><div className="break-words" key={label}>
              <dt className="text-sm text-muted">{label}</dt><dd>{plain(value)}</dd></div>)}</dl>
            {page==='support'&&<StaffSupport key={item.ref} client={client} row={item} recent={access.recent} done={reload} />}
          </section>}
          {access.recent&&commands(path,item??null).map((command)=><ActionForm key={path+':'+(item?.ref??'new')+':'+command.action}
            command={command} row={item??null} client={client} done={reload} />)}
        </>}
      </section>
    </div>}
  </div>
}
