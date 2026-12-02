import { useEffect,useRef,useState } from 'react'
import { Link,useSearchParams } from 'react-router-dom'
import { type SupabaseClient,FunctionsHttpError } from '@supabase/supabase-js'
import { supabaseConfig } from '../../lib/supabase/client'
import { verifiedArtifactBlob,verifiedVideoStream } from '../approvals/data'
import { localParts,toInstant } from '../planner/dates'
import type { Project } from '../studio/data'
import { privacyLabels,publishingStates,type YoutubeMetadata } from './metadata'

const platforms={youtube:'YouTube',instagram:'Instagram',facebook:'Facebook',tiktok:'TikTok',linkedin:'LinkedIn'}
type Platform=keyof typeof platforms
type Config={platform:Platform;readiness:string;private_only:boolean}
type Account={id:string;platform:Platform;display_name:string|null;external_account_id:string;connection_state:string;
  profile_url:string|null;scopes:string[];verified_at:string|null;token_expires_at:string|null;created_at:string}
type Option={approval_id:string;export_id:string;project_id:string;asset_id:string;version_id:string;checksum:string;
  size_bytes:number;settings:YoutubeMetadata}
type PlannerItem={id:string;project_id:string;title:string;planned_at:string|null;timezone:string;status:string}
type Job={id:string;approval_id:string;social_account_id:string;planner_item_id:string|null;status:string;scheduled_at:string|null;
  timezone:string;metadata:YoutubeMetadata;failure_code:string|null;published_url:string|null;external_post_id:string|null;
  attempt_count:number;platform_confirmed_at:string|null}
const configured=new Set(['development_testing','staging_verified','available'])
const defaultZone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
const zones=[...new Set([defaultZone,'UTC','Asia/Kolkata',...Intl.supportedValuesOf('timeZone')])]
const failureLabels:Record<string,string>={
  duplicate_submission:'Another record already submitted this export to the same destination and visibility. Reconcile that record first.',
  approval_changed:'The approval or authorized role changed. Review the latest artifact and settings.',
  connection_unavailable:'Verify the channel connection, granted permissions, and environment configuration.',
  ambiguous:'The provider response was inconclusive. Review the persisted upload session before retrying.',
  rate_limited:'The provider reported a quota or rate limit. Reconcile before attempting any further upload.',
  session_unavailable:'The provider session could not be confirmed. Operator reconciliation is required.',
  provider_failed:'The provider did not report a usable processed video. Review the provider record.',
  unsupported_media:'The exact artifact did not pass the MP4 compatibility checks.',
  artifact_unavailable:'The private artifact was unavailable or its size changed.',
  checksum_mismatch:'The private artifact does not match the approved checksum.',
}

async function loadWorkspace(client:SupabaseClient,brandId:string,signal:AbortSignal) {
  const [configuration,accounts,options,jobs,items,progress]=await Promise.all([
    client.from('publishing_provider_config').select('platform,readiness,private_only').abortSignal(signal)
      .overrideTypes<Config[],{merge:false}>(),
    client.from('social_accounts').select('id,platform,display_name,external_account_id,connection_state,profile_url,scopes,verified_at,token_expires_at,created_at')
      .eq('brand_id',brandId).order('created_at',{ascending:false}).limit(100).abortSignal(signal).overrideTypes<Account[],{merge:false}>(),
    client.rpc('cfa_publishing_options',{p_brand:brandId}).abortSignal(signal),
    client.from('publishing_jobs').select('id,approval_id,social_account_id,planner_item_id,status,scheduled_at,timezone,metadata,failure_code,published_url,external_post_id,attempt_count,platform_confirmed_at')
      .eq('brand_id',brandId).order('updated_at',{ascending:false}).limit(100).abortSignal(signal).overrideTypes<Job[],{merge:false}>(),
    client.from('planner_items').select('id,project_id,title,planned_at,timezone,status').eq('brand_id',brandId)
      .not('project_id','is',null).order('created_at',{ascending:false}).limit(100).abortSignal(signal)
      .overrideTypes<PlannerItem[],{merge:false}>(),
    client.rpc('cfa_youtube_upload_progress',{p_brand:brandId}).abortSignal(signal),
  ])
  if(configuration.error||accounts.error||options.error||jobs.error||items.error)throw new Error('Could not load publishing. Confirm the migration and retry.')
  return {configuration:configuration.data,accounts:accounts.data,options:Array.isArray(options.data)?options.data as Option[]:[],
    jobs:jobs.data,items:items.data,progress:progress.error?{}:progress.data as Record<string,number>}
}

function ReviewVideo({client,brandId,option}:{client:SupabaseClient;brandId:string;option:Option}) {
  const [preview,setPreview]=useState('')
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  const streamed=option.size_bytes>8388608
  useEffect(()=>{
    if(!attempt)return
    const controller=new AbortController()
    let url=''
    if(streamed){
      void verifiedVideoStream(client,brandId,{
        id:option.version_id,asset_id:option.asset_id,mime_type:'video/mp4',size_bytes:option.size_bytes,version_no:0,
      },option.checksum,AbortSignal.any([controller.signal,AbortSignal.timeout(90000)])).then((signed)=>{
        if(!controller.signal.aborted)setPreview(signed)
      },()=>{if(!controller.signal.aborted)setError('Authorized stream unavailable.')})
      return()=>controller.abort()
    }
    void verifiedArtifactBlob(client,brandId,{
      id:option.version_id,asset_id:option.asset_id,mime_type:'video/mp4',size_bytes:option.size_bytes,version_no:0,
    },option.checksum,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])).then((blob)=>{
      if(!controller.signal.aborted){url=URL.createObjectURL(blob);setPreview(url)}
    },(failure)=>{if(!controller.signal.aborted)setError(failure instanceof Error?failure.message:'Preview unavailable.')})
    return()=>{controller.abort();if(url)URL.revokeObjectURL(url)}
  },[attempt,brandId,client,option,streamed])
  return <div className="grid gap-2">
    {preview?<video className="w-full rounded-card bg-black" src={preview} controls />:
      <button className="studio-secondary w-fit" disabled={Boolean(attempt&&!error)} onClick={()=>{setError('');setAttempt((n)=>n+1)}}>
        {error?'Retry preview':attempt?'Verifying…':'Preview exact export'}
      </button>}
    {streamed&&<p className="text-xs text-muted">The preview verifies SHA-256 incrementally. The worker checks the approved file again before uploading.</p>}
    {error&&<p role="alert" className="text-sm">{error}</p>}
  </div>
}

function safePicture(input:string|null) {
  const url=input?URL.parse(input):null
  return url?.protocol==='https:'&&!url.username&&!url.password&&
    (url.hostname==='googleusercontent.com'||url.hostname.endsWith('.googleusercontent.com'))?url.href:null
}

export function PublishingStudio({client,brandId,projects}:{client:SupabaseClient;brandId:string;projects:Project[]}) {
  const [params]=useSearchParams()
  const initialPlanner=params.get('planner')??''
  const initialExport=params.get('export')??''
  const [data,setData]=useState<Awaited<ReturnType<typeof loadWorkspace>>|null>(null)
  const [revision,setRevision]=useState(0)
  const [platform,setPlatform]=useState<Platform>('youtube')
  const [accountId,setAccountId]=useState('')
  const [approvalId,setApprovalId]=useState('')
  const [plannerId,setPlannerId]=useState(initialPlanner)
  const [zone,setZone]=useState(defaultZone)
  const [local,setLocal]=useState('')
  const [current,setCurrent]=useState('')
  const [consent,setConsent]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [tab,setTab]=useState<'compose'|'accounts'|'history'>('compose')
  const [oauthResult]=useState(params.get('oauth'))
  const prefilled=useRef(false)
  const pending=useRef<{key:string;id:string}|null>(null)
  const readiness=data?.configuration.find((row)=>row.platform===platform)
  const ready=platform==='youtube'&&configured.has(readiness?.readiness??'')
  const accounts=data?.accounts.filter((row)=>row.platform===platform)??[]
  const planner=data?.items.find((row)=>row.id===plannerId)
  const options=data?.options.filter((row)=>(!planner||row.project_id===planner.project_id))??[]
  const selected=options.find((row)=>row.approval_id===approvalId)
    ??(!approvalId&&initialExport?options.find((row)=>row.export_id===initialExport):undefined)
  const settings=selected?.settings
  const linkedItems=data?.items.filter((row)=>row.status!=='published'&&(!selected||selected.project_id===row.project_id))??[]
  const account=accounts.find((row)=>row.id===accountId)
  const approvedAvailability=settings&&(!(readiness?.private_only||readiness?.readiness!=='available')||settings.privacy==='private')

  useEffect(()=>{
    const controller=new AbortController()
    void loadWorkspace(client,brandId,controller.signal).then((value)=>{
      if(controller.signal.aborted)return
      setData(value)
      if(!prefilled.current&&initialPlanner) {
        const item=value.items.find((row)=>row.id===initialPlanner)
        if(item){
          setZone(item.timezone)
          setLocal(item.planned_at?localParts(new Date(item.planned_at),item.timezone):'')
          prefilled.current=true
        }
      }
    },(failure:Error)=>{if(!controller.signal.aborted)setError(failure.message)})
    return()=>controller.abort()
  },[brandId,client,initialPlanner,revision])

  function refresh() { setRevision((n)=>n+1) }

  async function connection(action:'connect'|'test'|'disconnect',id:string|null=null) {
    if(action==='disconnect'&&!window.confirm('Disconnect this channel from this brand?'))return
    setBusy(true);setError('');setMessage('')
    try {
      const {data,error}=await client.functions.invoke<{url?:string;confirmed?:boolean}>('publishing-oauth',{
        body:{brandId,accountId:id,action},signal:AbortSignal.timeout(20000),
      })
      if(error)throw error
      if(action==='connect') {
        const launch=data?.url?URL.parse(data.url):null
        if(!launch||supabaseConfig.status!=='configured'||launch.origin!==new URL(supabaseConfig.url).origin||
          !launch.pathname.endsWith('/publishing-oauth/launch'))throw new Error('Unrecognized OAuth start URL')
        window.location.assign(launch.href)
        return
      }
      if(!data?.confirmed)throw new Error('Connection change was not confirmed.')
      setMessage(action==='test'?'Provider confirmed the channel.':'Channel disconnected from this brand.')
      refresh()
    } catch(failure) {
      let notice='Connection action failed. Verify the OAuth setup, channel permissions, and your brand role.'
      if(failure instanceof FunctionsHttpError){
        try { const body=await failure.context.json();if(typeof body?.error==='string')notice=body.error }
        catch { /* Fall back to the safe message. */ }
      }
      setError(notice);refresh()
    } finally {setBusy(false)}
  }

  async function write(action:'draft'|'schedule'|'now'|'cancel',id?:string) {
    if(action!=='cancel'&&(!selected||!account||!ready))return
    if(action!=='draft'&&!window.confirm(action==='cancel'?'Cancel this pending publishing job?':'Authorize the displayed destination, artifact and metadata?'))return
    const fingerprint=JSON.stringify([selected?.approval_id,accountId,plannerId])
    if(!id&&!current&&pending.current?.key!==fingerprint)pending.current={key:fingerprint,id:crypto.randomUUID()}
    const key=id||current||pending.current?.id
    if(!key)return
    setBusy(true);setError('');setMessage('')
    try {
      const when=action==='schedule'?toInstant(local,zone):null
      const {error}=await client.rpc('cfa_write_publishing',{
        p_brand:brandId,p_id:key,p_action:action,p_approval:selected?.approval_id??null,
        p_account:accountId||null,p_planner:plannerId||null,p_when:when,p_zone:zone,p_authorize:consent,
      })
      if(error)throw error
      if(action!=='cancel')setCurrent(key)
      else if(key===current){setCurrent('');pending.current=null}
      setMessage(action==='cancel'?'Job cancelled.':action==='draft'?'Draft saved.':'Authorization recorded. The trusted worker will process this job when due.')
      setConsent(false);refresh()
    } catch(failure) {
      const code=(failure as {code?:string}|null)?.code
      setError(code==='42501'?'Publishing authority and explicit authorization are required.'
        :code==='23505'?'An active or completed job already exists for this export and channel. Inspect its history.'
          :failure instanceof Error?failure.message:'Could not save this job. Verify approval, connection, and date.')
    } finally {setBusy(false)}
  }

  function edit(job:Job) {
    setCurrent(job.id);setApprovalId(job.approval_id);setAccountId(job.social_account_id)
    setPlannerId(job.planner_item_id??'');setZone(job.timezone);setConsent(false)
    setLocal(job.scheduled_at?localParts(new Date(job.scheduled_at),job.timezone):'')
    setTab('compose')
  }

  function reset() {
    setCurrent('');setApprovalId('');setAccountId('');setConsent(false);pending.current=null
  }

  const jobs=data?.jobs.filter((row)=>!initialPlanner||row.planner_item_id===initialPlanner)??[]
  const jobNotice=jobs.find((row)=>['published','private_confirmed','reconciliation_required','blocked_by_approval','blocked_by_authentication','failed'].includes(row.status))
  const projectName=(id:string)=>projects.find((row)=>row.id===id)?.name??'Approved project'
  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><h1>Social Publishing Studio</h1>
      <button className="studio-secondary" disabled={busy} onClick={()=>{setError('');refresh()}}>Refresh publishing</button></header>
    {oauthResult&&<p className="studio-panel text-sm" role="status">{oauthResult==='connected'
      ?'Check Social accounts for the verified YouTube channel.':'OAuth did not complete. Check account selection, permissions and configuration.'}</p>}
    {error&&<p className="studio-panel" role="alert">{error}</p>}
    {jobNotice&&tab!=='history'&&<div className="studio-panel flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-sm">{jobNotice.metadata?.title||'Publishing record'} · {publishingStates[jobNotice.status]}</p>
      <button className="studio-secondary" onClick={()=>setTab('history')}>Open publishing history</button>
    </div>}
    {message&&<p className="studio-panel" role="status">{message}</p>}
    {!data&&!error&&<p className="studio-panel" role="status">Loading publishing…</p>}
    {data&&<>
      <div className="studio-panel flex flex-wrap items-end gap-3">
        {(['compose','accounts','history'] as const).map((section)=><button key={section} aria-pressed={tab===section}
          className={tab===section?'studio-primary capitalize':'studio-secondary capitalize'} onClick={()=>setTab(section)}>
          {section==='accounts'?'Social accounts':section}</button>)}
        <label>Platform<select value={platform} onChange={(event)=>{setPlatform(event.target.value as Platform);reset()}}>
          {Object.entries(platforms).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>
        <p className="pb-2 text-sm text-muted">{platform==='youtube'
          ?(readiness?.readiness??'configuration_required').replaceAll('_',' ')
          :'Integration disabled pending official verification'}</p>
      </div>
      {tab==='accounts'&&<section className="studio-panel grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2>{platforms[platform]} accounts</h2>
          <button className="studio-primary" disabled={!ready||busy} onClick={()=>void connection('connect')}>Connect channel</button></div>
        {!accounts.length&&<p className="text-sm text-muted">{ready?'No channels are connected for this brand.':'Configure and verify this platform before connecting.'}</p>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {accounts.map((row)=>{
            const picture=safePicture(row.profile_url)
            return <li className="grid min-w-0 gap-3 rounded-card border border-line bg-raised p-4" key={row.id}>
              <div className="flex items-center gap-3">
                {picture&&<img alt="" src={picture} referrerPolicy="no-referrer" className="size-10 rounded-full" />}
                <div className="min-w-0"><p className="break-words font-semibold">{row.display_name??'Channel'}</p>
                  <p className="break-all text-xs text-muted">{row.external_account_id}</p></div>
              </div>
              <p className="text-sm capitalize">{row.connection_state.replaceAll('_',' ')}</p>
              <p className="text-xs text-muted">Added {new Date(row.created_at).toLocaleString()} · Verified {row.verified_at?new Date(row.verified_at).toLocaleString():'Unavailable'}</p>
              <p className="text-xs text-muted">Token expiry {row.token_expires_at?new Date(row.token_expires_at).toLocaleString():'Unavailable'}</p>
              <p className="break-all text-xs text-muted">{row.scopes.length?row.scopes.map((scope)=>scope.split('/').at(-1)).join(', '):'No recorded permissions'}</p>
              <p className="text-xs text-muted">{ready?'MP4 video upload · '+(readiness?.private_only||readiness?.readiness!=='available'?'Private staging':'Approved visibility'):'Publishing disabled'}</p>
              <div className="flex flex-wrap gap-2">
                <button className="studio-secondary" disabled={!ready||busy} onClick={()=>void connection('connect',row.id)}>Reconnect</button>
                <button className="studio-secondary" disabled={!ready||busy||row.connection_state==='disconnected'} onClick={()=>void connection('test',row.id)}>Test connection</button>
                <button className="studio-secondary" disabled={busy||row.connection_state==='disconnected'} onClick={()=>void connection('disconnect',row.id)}>Disconnect</button>
              </div>
            </li>
          })}
        </ul>
      </section>}
      {tab==='compose'&&<div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <section className="studio-panel grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2>Publishing draft</h2>
            {current&&<button className="studio-secondary" disabled={busy} onClick={reset}>New draft</button>}</div>
          {!ready&&<p className="text-sm text-muted">Publishing is disabled for this platform or environment.</p>}
          <fieldset disabled={busy||!ready} className="grid gap-3 sm:grid-cols-2">
            <label>Connected channel<select value={accountId} disabled={Boolean(current)} onChange={(event)=>{setAccountId(event.target.value);setConsent(false)}}>
              <option value="">Choose channel</option>{accounts.filter((row)=>row.connection_state==='connected')
                .map((row)=><option key={row.id} value={row.id}>{row.display_name}</option>)}</select></label>
            <label>Exact approval<select value={selected?.approval_id??''} disabled={Boolean(current)} onChange={(event)=>{setApprovalId(event.target.value);setConsent(false)}}>
              <option value="">Choose approved export</option>{options.map((row)=><option key={row.approval_id} value={row.approval_id}>
                {projectName(row.project_id)} · {row.settings.title}</option>)}</select></label>
            <label>Planner item<select value={plannerId} disabled={Boolean(current)||Boolean(initialPlanner)} onChange={(event)=>{
              const row=linkedItems.find((item)=>item.id===event.target.value)
              setPlannerId(event.target.value);setConsent(false)
              if(row){setZone(row.timezone);setLocal(row.planned_at?localParts(new Date(row.planned_at),row.timezone):'')}
            }}><option value="">None</option>{linkedItems.map((row)=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
            <label>Time zone<select value={zone} onChange={(event)=>{setZone(event.target.value);setConsent(false)}}>
              {zones.map((item)=><option key={item}>{item}</option>)}</select></label>
            <label>Scheduled date and time<input type="datetime-local" value={local}
              onChange={(event)=>{setLocal(event.target.value);setConsent(false)}} /></label>
          </fieldset>
          {!selected&&<p className="text-sm text-muted">Choose a verified MP4 whose exact YouTube settings were approved.</p>}
          <Link className="studio-link" to={initialExport?`/approvals?export=${encodeURIComponent(initialExport)}&youtube=1`:'/approvals'}>Prepare metadata and request approval</Link>
          {settings&&selected&&<>
            <ReviewVideo key={selected.approval_id} client={client} brandId={brandId} option={selected} />
            <dl className="grid min-w-0 gap-2 rounded-card bg-raised p-4 text-sm">
              <dt className="font-semibold">Approved YouTube configuration</dt><dd>{settings.title}</dd>
              <dd className="whitespace-pre-wrap break-words">{settings.description}</dd>
              <dd>{new TextEncoder().encode(settings.description).length} / 5000 description bytes</dd>
              <dd>{privacyLabels[settings.privacy]} · Category {settings.category}</dd>
              <dd>Made for children {settings.madeForKids?'Yes':'No'} · Synthetic content {settings.synthetic?'Yes':'No'}</dd>
              <dd className="break-all">Tags {settings.tags.join(', ')||'None'}</dd>
              <dd className="break-all text-xs text-muted">SHA-256 {selected.checksum}</dd>
            </dl>
          </>}
        </section>
        <aside className="studio-panel grid gap-4">
          <h2>Publishing eligibility</h2>
          <ul className="grid gap-1 text-sm text-muted">
            <li>{account?'Channel selected':'Choose a connected channel'}</li>
            <li>{selected?'Exact export and metadata selected':'Choose an exact approval'}</li>
            <li>{approvedAvailability?'Approved visibility permitted':'Check approved visibility and environment readiness'}</li>
          </ul>
          <label className="studio-option"><input type="checkbox" checked={consent}
            onChange={(event)=>setConsent(event.target.checked)} disabled={busy||!ready||!account||!approvedAvailability} />
            Authorize this exact export, configuration, and destination.</label>
          <button className="studio-secondary" disabled={busy||!ready||!account||!approvedAvailability} onClick={()=>void write('draft')}>Save draft</button>
          <button className="studio-secondary" disabled={busy||!consent||!local||!account||!approvedAvailability} onClick={()=>void write('schedule')}>Schedule publication</button>
          <button className="studio-primary" disabled={busy||!consent||!account||!approvedAvailability} onClick={()=>void write('now')}>
            {settings?.privacy==='private'?'Authorize private upload now':'Authorize publishing now'}</button>
          <p className="text-xs text-muted">The trusted worker runs independently of this browser. Private staging uploads leave Planner publication status unchanged.</p>
        </aside>
      </div>}
      {tab==='history'&&<section className="studio-panel grid gap-4">
        <h2>{initialPlanner?'Planner publishing history':'Publishing history'}</h2>
        {!jobs.length&&<p className="text-sm text-muted">No publishing records in this scope.</p>}
        <ul className="divide-y divide-line">
          {jobs.map((job)=><li key={job.id} className="grid gap-2 py-4">
            <p className="break-words font-semibold">{job.metadata?.title||'Publishing record'} · {publishingStates[job.status]??job.status}</p>
            {data.progress?.[job.id]>0&&<p className="text-sm text-muted">{data.progress[job.id].toLocaleString()} bytes acknowledged by YouTube</p>}
            <p className="text-xs text-muted">
              {job.scheduled_at?`Planned ${localParts(new Date(job.scheduled_at),job.timezone).replace('T',' ')} ${job.timezone} · `:''}
              {job.attempt_count} worker attempts
            </p>
            {job.failure_code&&<p className="text-sm">{failureLabels[job.failure_code]??'Operator review is required.'}</p>}
            {job.external_post_id&&<p className="break-all text-xs">Provider ID {job.external_post_id}</p>}
            {job.published_url&&job.external_post_id&&/^[A-Za-z0-9_-]{11}$/.test(job.external_post_id)&&
              <a className="studio-link" target="_blank" rel="noopener noreferrer" href={`https://www.youtube.com/watch?v=${job.external_post_id}`}>Open confirmed video</a>}
            {job.platform_confirmed_at&&<p className="text-xs text-muted">Confirmed {new Date(job.platform_confirmed_at).toLocaleString()}</p>}
            <div className="flex flex-wrap gap-2">
              {['draft','scheduled'].includes(job.status)&&<button className="studio-secondary" disabled={busy} onClick={()=>edit(job)}>Open schedule</button>}
              {['draft','scheduled','blocked_by_approval','blocked_by_authentication'].includes(job.status)&&
                <button className="studio-secondary" disabled={busy} onClick={()=>void write('cancel',job.id)}>Cancel job</button>}
            </div>
          </li>)}
        </ul>
      </section>}
    </>}
  </div>
}
