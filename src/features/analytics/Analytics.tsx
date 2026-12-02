import { useEffect,useState,type FormEvent } from 'react'
import { Link,useSearchParams } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseConfig } from '../../lib/supabase/client'
import type { Project } from '../studio/data'
import { csvCell,countDays,dateOnly,dateShift,delta,formatValue,interactions,metricCatalog,providerToday,subscriberNet,sumKnown,type Daily } from './metrics'
import { analyticsScope,initialRange,readReport,type Account,type Campaign,type Decision,type Experiment,type ExperimentBody,type Filters,type Provider,type Report,type Sync } from './data'
import { recommendations,type Content,type Recommendation } from './recommendations'

const views=['Overview','Content','Audience','Recommendations','Experiments','Sources','Report'] as const
const display=(value:string)=>value.replaceAll('_',' ')
const printedDate=(value:string|null|undefined)=>value?new Date(value).toLocaleString():'Unavailable'
const videoId=/^[A-Za-z0-9_-]{11}$/
const publishedUrl=(video:string)=>videoId.test(video)?'https://www.youtube.com/watch?v='+video:null
const ready=(account:Account)=>account.platform==='youtube'&&account.connection_state==='connected'&&account.scopes.includes(analyticsScope)
const blank:ExperimentBody={name:'',hypothesis:'',type:'thumbnail',status:'draft',metric:'views',supporting:'',original:'',alternative:'',start:'',end:'',notes:''}
type Sort='views'|'watch_minutes'|'confirmed'
const missing=['Audience retention','Impressions and click-through rate','Revenue','Geography','Language','Age and gender','Viewer segments','Devices','Traffic sources','Viewer activity']
type Info={accounts:Account[];jobs:Sync[];provider:Provider|null;campaigns:Campaign[];decisions:Decision[];experiments:Experiment[]}

async function readInfo(client:SupabaseClient,brand:string,signal:AbortSignal):Promise<Info> {
  const [accounts,jobs,provider,campaigns,decisions,experiments]=await Promise.all([
    client.from('social_accounts').select('id,platform,display_name,connection_state,scopes').eq('brand_id',brand)
      .abortSignal(signal).overrideTypes<Account[],{merge:false}>(),
    client.from('analytics_sync_jobs').select('id,account_id,created_at,updated_at,state,attempts,due_at,error_code,successful,skipped')
      .eq('brand_id',brand).order('created_at',{ascending:false}).limit(200).abortSignal(signal).overrideTypes<Sync[],{merge:false}>(),
    client.from('analytics_provider_config').select('readiness,refresh_minutes').eq('platform','youtube')
      .abortSignal(signal).maybeSingle().overrideTypes<Provider,{merge:false}>(),
    client.from('campaigns').select('id,name').eq('brand_id',brand).order('name').limit(100)
      .abortSignal(signal).overrideTypes<Campaign[],{merge:false}>(),
    client.from('analytics_decisions').select('publication_id,kind,status').eq('brand_id',brand).limit(200)
      .abortSignal(signal).overrideTypes<Decision[],{merge:false}>(),
    client.from('analytics_experiments').select('id,publication_id,body').eq('brand_id',brand).order('updated_at',{ascending:false}).limit(100)
      .abortSignal(signal).overrideTypes<Experiment[],{merge:false}>(),
  ])
  if(accounts.error||jobs.error||provider.error||campaigns.error||decisions.error||experiments.error)
    throw new Error('Analytics sources could not load. Confirm the Phase 5D migration and your brand access.')
  return {accounts:accounts.data,jobs:jobs.data,provider:provider.data,campaigns:campaigns.data,decisions:decisions.data,experiments:experiments.data}
}

function Trend({title,days,value}:{title:string;days:Daily[];value:(row:Daily)=>number|null|undefined}) {
  const points=days.flatMap((row)=>{
    const point=value(row)
    return point==null?[]:[{day:row.day,value:point}]
  })
  const scale=Math.max(1,...points.map((row)=>Math.abs(row.value)))
  return <section className="studio-panel grid gap-3">
    <h3>{title}</h3>
    {!points.length?<p className="text-sm text-muted">No recorded values.</p>:<>
      <div aria-hidden="true" className="flex h-24 items-end gap-px overflow-hidden rounded-card border border-line bg-raised p-2">
        {points.map((row)=><div key={row.day} className={'min-w-0 flex-1 rounded-t '+(row.value<0?'bg-muted':'bg-accent')}
          style={{height:Math.max(2,Math.abs(row.value)/scale*100)+'%'}} title={row.day+' · '+formatValue(row.value)} />)}
      </div>
      <p className="text-xs text-muted">{points[0].day} to {points.at(-1)?.day} · {points.length} measured dates</p>
      <details className="text-sm"><summary className="cursor-pointer">Daily values</summary>
        <dl className="mt-2 grid grid-cols-2 gap-1">{points.map((row)=><div className="contents" key={row.day}>
          <dt>{row.day}</dt><dd>{formatValue(row.value)}</dd></div>)}</dl>
      </details>
    </>}
  </section>
}

function Totals({report,prior}:{report:Report;prior:Report|null}) {
  const cards=[
    ['Views',sumKnown(report.daily.map((row)=>row.views)),prior?sumKnown(prior.daily.map((row)=>row.views)):null],
    ['Watch time (min)',sumKnown(report.daily.map((row)=>row.watch_minutes)),null],
    ['Interactions',sumKnown(report.daily.map(interactions)),null],
    ['Video-attributed subscriber change',sumKnown(report.daily.map(subscriberNet)),null],
    ['Publications in period',report.published,null],
    ['Views per measured publication',report.measured?(sumKnown(report.daily.map((row)=>row.views))??0)/report.measured:null,null],
  ] as const
  return <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
    {cards.map(([label,amount,previous])=>{
      const change=label==='Views'&&report.complete&&prior?.complete&&report.cohort===prior.cohort?delta(amount,previous):null
      return <div className="studio-panel" key={label}><dt className="text-sm text-muted">{label}</dt>
        <dd className="text-xl font-semibold">{formatValue(amount)}</dd>
        {label==='Views'&&<dd className="text-xs text-muted">{change===null?'Comparable prior period unavailable':formatValue(change)+'% vs prior period'}</dd>}
      </div>
    })}
  </dl>
}

function download(filename:string,body:string,mime:string) {
  const href=URL.createObjectURL(new Blob([body],{type:mime}))
  const anchor=document.createElement('a')
  anchor.href=href;anchor.download=filename;anchor.click()
  window.setTimeout(()=>URL.revokeObjectURL(href),1000)
}

function exportReport(kind:'csv'|'json',report:Report,filter:Filters,brand:string) {
  const meta={brand,account:filter.account||'All authorized accounts',start:filter.start,end:filter.end,
    dataSource:report.source,lastSync:report.synced,exportedAt:new Date().toISOString(),
    limits:'Content rows reflect the visible page. Daily totals cover the filtered scope. Empty cells are unavailable. Video-attributed metrics exclude otherwise untracked publications.'}
  if(kind==='json')return download('creatorflowai-analytics.json',JSON.stringify({metadata:meta,metrics:metricCatalog,report},null,2),'application/json')
  const keys=Object.keys(metricCatalog) as (keyof typeof metricCatalog)[]
  const rows=[['Title','Channel','Format','Confirmed',...keys.map((key)=>metricCatalog[key].name+' ('+metricCatalog[key].unit+')')],
    ...report.rows.map((row)=>[row.title,row.channel,row.format,row.confirmed,...keys.map((key)=>row[key])])]
  download('creatorflowai-analytics.csv',[
    ...Object.entries(meta).map((row)=>row.map(csvCell).join(',')), '',
    ...rows.map((row)=>row.map(csvCell).join(',')),
  ].join('\r\n'),'text/csv;charset=utf-8')
}

function ExperimentForm({items,existing,busy,save}:{items:Content[];existing?:Experiment;busy:boolean
  save:(id:string,publication:string,body:ExperimentBody)=>void}) {
  const [body,setBody]=useState(existing?.body??blank)
  const [publication,setPublication]=useState(existing?.publication_id??'')
  const [id]=useState(existing?.id??crypto.randomUUID())
  const field=(key:keyof ExperimentBody)=>(event:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>)=>
    setBody((value)=>({...value,[key]:event.target.value}))
  return <form className="studio-panel grid gap-3" onSubmit={(event)=>{event.preventDefault();save(id,publication,body)}}>
    <h3>{existing?'Edit experiment':'New experiment'}</h3>
    <label>Publication<select required value={publication} disabled={Boolean(existing)} onChange={(event)=>setPublication(event.target.value)}>
      <option value="">Choose publication</option>{items.map((row)=><option key={row.id} value={row.id}>{row.title}</option>)}
      {existing&&!items.some((row)=>row.id===publication)&&<option value={publication}>Saved publication</option>}
    </select></label>
    <label>Experiment name<input required maxLength={120} value={body.name} onChange={field('name')} /></label>
    <label>Hypothesis<textarea required maxLength={2000} value={body.hypothesis} onChange={field('hypothesis')} /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Experiment type<select value={body.type} onChange={field('type')}>{['thumbnail','title','hook','duration','publishing_time','format']
        .map((type)=><option key={type} value={type}>{display(type)}</option>)}</select></label>
      <label>Primary metric<select value={body.metric} onChange={field('metric')}>{Object.entries(metricCatalog)
        .map(([key,value])=><option key={key} value={key}>{value.name}</option>)}</select></label>
      <label>Original version<input maxLength={400} value={body.original} onChange={field('original')} /></label>
      <label>Alternative version<input maxLength={400} value={body.alternative} onChange={field('alternative')} /></label>
      <label>Start<input type="date" value={body.start} onChange={field('start')} /></label>
      <label>End<input type="date" value={body.end} onChange={field('end')} /></label>
    </div>
    <label>Supporting metrics<input maxLength={400} value={body.supporting} onChange={field('supporting')} /></label>
    <label>Result notes<textarea maxLength={2000} value={body.notes} onChange={field('notes')} /></label>
    <label>Status<select value={body.status} onChange={field('status')}><option>draft</option><option>observing</option><option>complete</option></select></label>
    <p className="text-sm text-muted">Observational comparison. Save hypotheses and notes without changing the live publication.</p>
    <button className="studio-primary w-fit" disabled={busy}>Save experiment</button>
  </form>
}

export function AnalyticsSummary({client,brandId}:{client:SupabaseClient;brandId:string}) {
  const [report,setReport]=useState<Report|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    void readReport(client,brandId,initialRange(),controller.signal).then((data)=>{
      if(!controller.signal.aborted)setReport(data)
    },()=>{})
    return ()=>controller.abort()
  },[client,brandId])
  return <section className="studio-panel grid gap-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2>Content performance</h2><Link className="studio-link" to="/analytics">Open analytics</Link></div>
    {report?.measured?<><p>{formatValue(sumKnown(report.daily.map((row)=>row.views)))} recorded views · Last 28 days</p>
      <p className="text-sm text-muted">{formatValue(sumKnown(report.daily.map(interactions)))} recorded interactions · Synced {printedDate(report.synced)}</p>
      {report.rows[0]&&<p className="text-sm">Top recorded publication · {report.rows[0].title}</p>}</>:
      <p className="text-sm text-muted">Connect a YouTube analytics source and synchronize confirmed publications to see measured performance.</p>}
  </section>
}

export function Analytics({client,brandId,brandName,projects}:{client:SupabaseClient;brandId:string;brandName:string;projects:Project[]}) {
  const [params]=useSearchParams()
  const [tab,setTab]=useState<typeof views[number]>(params.has('oauth')?'Sources':'Overview')
  const [filters,setFilters]=useState<Filters>(()=>({...initialRange(),project:params.get('project')??''}))
  const [observedAt,setObservedAt]=useState(Date.now)
  const [today]=useState(providerToday)
  const [period,setPeriod]=useState('28')
  const [info,setInfo]=useState<Info|null>(null)
  const [report,setReport]=useState<Report|null>(null)
  const [prior,setPrior]=useState<Report|null>(null)
  const [revision,refresh]=useState(0)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [handoff,setHandoff]=useState('')
  const [busy,setBusy]=useState(false)
  const [reportStatus,setReportStatus]=useState<'loading'|'error'|'ready'>('loading')
  const [selected,setSelected]=useState('')
  const [detail,setDetail]=useState<Report|null>(null)
  const [preview,setPreview]=useState(false)
  const [sort,setSort]=useState<Sort>('views')
  const [experiment,setExperiment]=useState('')
  const suggestions=report?recommendations(report.rows,filters.start,filters.end):[]
  const rows=report?.rows??[]
  const current=detail?.rows[0]
  const datesValid=dateOnly(filters.start)&&dateOnly(filters.end)&&filters.start<=filters.end&&countDays(filters.start,filters.end)<=90&&filters.end<today

  useEffect(()=>{
    const controller=new AbortController()
    void readInfo(client,brandId,controller.signal).then((result)=>{if(!controller.signal.aborted){setInfo(result);setObservedAt(Date.now())}},
      (failure:Error)=>{if(!controller.signal.aborted)setError(failure.message)})
    return ()=>controller.abort()
  },[client,brandId,revision])

  useEffect(()=>{
    if(!datesValid)return
    const controller=new AbortController()
    void readReport(client,brandId,filters,controller.signal).then((data)=>{
      if(!controller.signal.aborted){setReport(data);setReportStatus('ready')}
    },()=>{if(!controller.signal.aborted)setReportStatus('error')})
    const days=countDays(filters.start,filters.end)
    void readReport(client,brandId,{...filters,start:dateShift(filters.start,-days),end:dateShift(filters.start,-1),offset:0},controller.signal)
      .then((data)=>{if(!controller.signal.aborted)setPrior(data)},()=>{})
    return ()=>controller.abort()
  },[client,brandId,datesValid,filters,revision])

  useEffect(()=>{
    if(!selected||!datesValid)return
    const controller=new AbortController()
    void readReport(client,brandId,{start:filters.start,end:filters.end,publication:selected},controller.signal)
      .then((data)=>{if(!controller.signal.aborted)setDetail(data)},()=>{})
    return ()=>controller.abort()
  },[client,brandId,selected,datesValid,filters.start,filters.end,revision])

  function filter(update:Partial<Filters>) {
    setReport(null);setPrior(null);setDetail(null);setSelected('');setPreview(false);setReportStatus('loading')
    setFilters((previous)=>({...previous,offset:0,...update}))
  }
  function reload() {refresh((value)=>value+1)}
  async function rpc(name:string,args:Record<string,unknown>,message:string) {
    setBusy(true);setError('');setNotice('');setHandoff('')
    try {
      const {error,data}=await client.rpc(name,{p_brand:brandId,...args})
      if(error) {
        setError(error.code==='42501'?'Your brand role cannot perform this action.':
          error.code==='54000'?'The minimum refresh interval has not elapsed.':'The action was not confirmed. Verify access, configuration, and your inputs.')
        return null
      }
      if(!data){setError('The action was not confirmed.');return null}
      setNotice(message);reload();return String(data)
    } catch {setError('The request failed. Refresh before trying again.');return null}
    finally {setBusy(false)}
  }
  async function oauth(account:string) {
    setBusy(true);setError('')
    try {
      const result=await client.functions.invoke<{url:string}>('publishing-oauth',{body:{brandId,accountId:account,action:'analytics'}})
      const url=result.data?.url?URL.parse(result.data.url):null
      if(result.error||!url||supabaseConfig.status!=='configured'||url.origin!==new URL(supabaseConfig.url).origin||
        url.pathname!=='/functions/v1/publishing-oauth/launch')throw new Error()
      window.location.assign(url.href)
    } catch {setError('Could not start YouTube analytics consent. Verify the staging configuration and your publishing role.')}
    finally {setBusy(false)}
  }
  async function act(item:Recommendation,action:'saved'|'dismissed'|'planner'|'assistant') {
    const id=await rpc('cfa_analytics_handoff',{p_publication:item.publication,p_kind:item.kind,p_action:action,p_idea:crypto.randomUUID()},
      action==='planner'?'Unscheduled Planner idea created.':action==='assistant'?'Assistant conversation created.':action==='saved'?'Recommendation saved.':'Recommendation dismissed.')
    if(id&&action==='planner')setHandoff('/planner?item='+encodeURIComponent(id))
    if(id&&action==='assistant')setHandoff('/assistant?conversation='+encodeURIComponent(id))
  }
  function applySearch(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    filter({query:String(new FormData(event.currentTarget).get('query')??'')})
  }

  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-sm text-muted">{brandName}</p><h1>Content Analytics</h1></div>
      <button className="studio-secondary" onClick={reload}>Refresh dashboard</button>
    </header>
    {error&&<p className="studio-panel" role="alert">{error}</p>}
    {(notice||params.has('oauth'))&&<p className="studio-panel" role="status">{notice||'Review the saved YouTube analytics permission below.'}{handoff&&<> <Link className="studio-link" to={handoff}>Open draft</Link></>}</p>}
    <nav aria-label="Analytics views" className="flex flex-wrap gap-2 print:hidden">{views.map((view)=><button key={view} aria-pressed={view===tab}
      className={view===tab?'studio-primary':'studio-secondary'} onClick={()=>setTab(view)}>{view}</button>)}</nav>
    {tab!=='Sources'&&<section className="studio-panel grid gap-3 sm:grid-cols-2 lg:grid-cols-4 print:hidden" aria-label="Analytics filters">
      <label>Reporting period<select value={period} onChange={(event)=>{
        const key=event.target.value;setPeriod(key);if(key!=='custom')filter(initialRange(Number(key)))
      }}>
        <option value="7">Last 7 days</option><option value="28">Last 28 days</option><option value="30">Last 30 days</option>
        <option value="90">Last 90 days</option><option value="custom">Custom date range</option>
      </select></label>
      {period==='custom'&&<>
        <label>From<input type="date" value={filters.start} onChange={(event)=>filter({start:event.target.value})} /></label>
        <label>Through<input type="date" value={filters.end} onChange={(event)=>filter({end:event.target.value})} /></label>
      </>}
      <label>Connected account<select value={filters.account??''} onChange={(event)=>filter({account:event.target.value})}>
        <option value="">All authorized YouTube channels</option>{info?.accounts.filter(ready).map((account)=><option key={account.id} value={account.id}>{account.display_name}</option>)}
      </select></label>
      <label>Project<select value={filters.project??''} onChange={(event)=>filter({project:event.target.value})}>
        <option value="">All projects</option>{projects.map((project)=><option key={project.id} value={project.id}>{project.name}</option>)}
      </select></label>
      <label>Campaign<select value={filters.campaign??''} onChange={(event)=>filter({campaign:event.target.value})}>
        <option value="">All campaigns</option>{info?.campaigns.map((campaign)=><option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
      </select></label>
      <label>Content format<select value={filters.format??''} onChange={(event)=>filter({format:event.target.value})}>
        <option value="">All formats</option>{[...new Set(projects.map((item)=>item.content_type))].map((key)=><option key={key} value={key}>{display(key)}</option>)}
      </select></label>
      <label>Recorded language<select value={filters.language??''} onChange={(event)=>filter({language:event.target.value})}>
        <option value="">All languages</option>{[...new Set(projects.flatMap((item)=>item.brief?.language?[item.brief.language]:[]))]
          .map((key)=><option key={key}>{key}</option>)}</select></label>
      <form className="flex flex-wrap items-end gap-2" onSubmit={applySearch}>
        <label className="min-w-0 flex-1">Find published content<input name="query" maxLength={100} type="search" /></label>
        <button className="studio-secondary">Search</button>
      </form>
      <p className="text-sm text-muted lg:col-span-4">{filters.start} through {filters.end} · Pacific reporting dates · YouTube</p>
    </section>}
    {!datesValid&&tab!=='Sources'&&<p role="alert">Choose a past reporting range of 1–90 days.</p>}
    {datesValid&&tab!=='Sources'&&reportStatus==='loading'&&<p role="status">Loading analytics…</p>}
    {datesValid&&tab!=='Sources'&&reportStatus==='error'&&<p role="alert">Analytics could not load. Check migration and access or refresh the dashboard.</p>}
    {report&&datesValid&&tab!=='Sources'&&<p className="text-sm text-muted">
      {report.measured} of {report.total} publications with reported views · {report.synced?'Last retrieval '+printedDate(report.synced):'No provider rows for this range'}
      {!report.complete&&' · Reporting coverage may be partial'}
    </p>}
    {report&&(tab==='Overview'||tab==='Report')&&<>
      <Totals report={report} prior={prior} />
      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Trend title="Views over time" days={report.daily} value={(row)=>row.views} />
        <Trend title="Watch time (minutes)" days={report.daily} value={(row)=>row.watch_minutes} />
        <Trend title="Video-attributed subscriber change" days={report.daily} value={subscriberNet} />
        <Trend title="Reported engagement" days={report.daily} value={interactions} />
        <Trend title="Publishing frequency" days={report.publishing.map((row)=>({day:row.day,views:row.publications}))} value={(row)=>row.views} />
      </section>
      <section className="studio-panel grid gap-2"><h2>Format and campaign performance</h2>
        {!report.groups.length&&<p>No matching publications.</p>}
        <ul className="divide-y divide-line">{report.groups.map((group)=><li key={group.format+'-'+group.campaign} className="flex flex-wrap justify-between gap-1 py-2 text-sm">
          <span>{display(group.format)} · {group.campaign_name??'No campaign'}</span>
          <span>{formatValue(group.views)} views · {group.measured}/{group.items} measured</span>
        </li>)}</ul>
      </section>
    </>}
    {tab==='Content'&&report&&<section className="studio-panel grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2>Published content performance</h2>
        <label>Sort this page<select value={sort} onChange={(event)=>setSort(event.target.value as typeof sort)}>
          <option value="views">Views</option><option value="watch_minutes">Watch time</option><option value="confirmed">Publication date</option>
        </select></label></div>
      {!rows.length&&<p>No confirmed publications for the selected range and filters.</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm">
        <thead><tr className="border-b border-line">{['Content','Channel','Project and format','Confirmed date','Views','Watch minutes','Avg. seconds','Interactions','Subscriber change']
          .map((name)=><th key={name} className="p-2">{name}</th>)}</tr></thead>
        <tbody>{[...rows].sort((a,b)=>sort==='confirmed'?b.confirmed.localeCompare(a.confirmed):(b[sort]??-1)-(a[sort]??-1)).map((row)=><tr key={row.id} className="border-b border-line">
          <td className="p-2"><button className="studio-link text-left" onClick={()=>{setSelected(row.id);setDetail(null);setPreview(false)}}>{row.title}</button></td>
          <td className="p-2">YouTube · {row.channel}</td><td className="p-2">{row.project_name} · {display(row.format)}</td>
          <td className="p-2">{printedDate(row.confirmed)}</td><td className="p-2">{formatValue(row.views)}</td>
          <td className="p-2">{formatValue(row.watch_minutes)}</td><td className="p-2">{formatValue(row.average_view_seconds)}</td>
          <td className="p-2">{formatValue(interactions(row))}</td><td className="p-2">{formatValue(subscriberNet(row))}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="flex flex-wrap gap-2">
        <button className="studio-secondary" disabled={!filters.offset} onClick={()=>filter({offset:Math.max(0,(filters.offset??0)-20)})}>Previous page</button>
        <button className="studio-secondary" disabled={(filters.offset??0)+20>=report.total} onClick={()=>filter({offset:(filters.offset??0)+20})}>Next page</button>
        <button className="studio-secondary" disabled={!rows.length} onClick={()=>exportReport('csv',report,filters,brandName)}>Export page CSV</button>
      </div>
    </section>}
    {tab==='Content'&&selected&&<section className="studio-panel grid min-w-0 gap-3">
      <h2>{current?.title??'Publication detail'}</h2>
      {!current&&<p role="status">No publication detail is available yet.</p>}
      {current&&detail&&<>
        <p>{current.channel} · {display(current.format)} · {current.language??'Language unavailable'}</p>
        <p className="break-all text-xs text-muted">Export {current.export_id} · Exact asset version {current.asset_version??'Unavailable'}</p>
        <p className="text-sm">YouTube Analytics daily report · Last retrieval {printedDate(current.synced)}</p>
        <p className="text-sm">Audience retention is unavailable for this report.</p>
        <div className="flex flex-wrap gap-3"><Link className="studio-link" to={'/projects/'+current.project}>Open project</Link>
          {publishedUrl(current.video)&&<a className="studio-link" href={publishedUrl(current.video)??''} target="_blank" rel="noreferrer">Watch on YouTube</a>}
          {!preview&&publishedUrl(current.video)&&<button className="studio-secondary" onClick={()=>setPreview(true)}>Load YouTube preview</button>}
        </div>
        {preview&&publishedUrl(current.video)&&<iframe className="aspect-video w-full max-w-xl rounded-card" title="YouTube preview"
          referrerPolicy="strict-origin-when-cross-origin" src={'https://www.youtube-nocookie.com/embed/'+current.video} allowFullScreen />}
        <dl className="grid gap-2 sm:grid-cols-3">{Object.entries(metricCatalog).map(([key,value])=><div key={key}>
          <dt className="text-sm text-muted">{value.name}</dt><dd>{formatValue(current[key as keyof typeof metricCatalog])} {value.unit==='count'?'':value.unit}</dd>
        </div>)}</dl>
        {detail.cumulative&&<div className="rounded-card border border-line p-3 text-sm">
          <h3>Latest cumulative snapshot</h3>
          <p>{formatValue(detail.cumulative.metrics.views)} views · {formatValue(detail.cumulative.metrics.likes)} likes · {formatValue(detail.cumulative.metrics.comments)} comments</p>
          <p className="text-muted">YouTube Data API · {printedDate(detail.cumulative.retrievedAt)} · Lifetime counts as of retrieval</p>
        </div>}
        <Trend title="Daily publication views" days={detail.daily} value={(row)=>row.views} />
      </>}
    </section>}
    {tab==='Audience'&&<section className="studio-panel grid gap-3"><h2>Audience reporting</h2>
      <p>Video-attributed subscriber counts appear when YouTube reports them. Channel-wide growth and privacy-thresholded audience reports are unavailable.</p>
      <ul className="grid gap-2 text-sm sm:grid-cols-2">{missing.map((name)=><li key={name}>{name} · Unavailable</li>)}</ul>
    </section>}
    {(tab==='Recommendations'||tab==='Report')&&<section className="studio-panel grid gap-3"><h2>Performance recommendations</h2>
      {!suggestions.length&&<p>No recommendations for this cohort. Comparative suggestions require full date coverage and at least four comparable peers on the current page.</p>}
      {suggestions.filter((item)=>!info?.decisions.some((row)=>row.publication_id===item.publication&&row.kind===item.kind&&row.status==='dismissed')).map((item)=><article
        key={item.publication+'-'+item.kind} className="grid gap-2 rounded-card border border-line bg-raised p-4">
        <h3>{item.title}</h3>
        <p className="text-sm text-muted">{item.strength} · {rows.find((row)=>row.id===item.publication)?.title}</p>
        <p>{item.reason} {item.next}</p>
        <p className="text-sm">{Object.entries(item.evidence).map(([key,value])=>key.replace(/([A-Z])/g,' $1').toLowerCase()+' '+formatValue(value)).join(' · ')}</p>
        <p className="text-xs text-muted">{filters.start} to {filters.end} · YouTube Analytics daily reports · {item.limitations}</p>
        {tab==='Recommendations'&&<div className="flex flex-wrap gap-2">
          <button className="studio-secondary" disabled={busy} onClick={()=>void act(item,'saved')}>
            {info?.decisions.some((row)=>row.publication_id===item.publication&&row.kind===item.kind&&row.status==='saved')?'Saved':'Save'}</button>
          <button className="studio-secondary" disabled={busy} onClick={()=>void act(item,'dismissed')}>Dismiss</button>
          <button className="studio-secondary" disabled={busy} onClick={()=>void act(item,'planner')}>Add Planner idea</button>
          <button className="studio-secondary" disabled={busy} onClick={()=>void act(item,'assistant')}>Start Assistant conversation</button>
          <Link className="studio-link" to={'/projects/new?format='+encodeURIComponent(rows.find((row)=>row.id===item.publication)?.format??'short_video')+'&name='+encodeURIComponent(item.title)}>Open draft project wizard</Link>
        </div>}
      </article>)}
    </section>}
    {tab==='Experiments'&&<div className="grid gap-4 md:grid-cols-2">
      <section className="studio-panel grid content-start gap-2"><h2>Content experiments</h2>
        <button className="studio-secondary" onClick={()=>setExperiment('')}>New experiment</button>
        {info?.experiments.map((item)=><button key={item.id} className="studio-secondary text-left" onClick={()=>setExperiment(item.id)}>
          {item.body.name} · {item.body.status}</button>)}
      </section>
      <ExperimentForm key={experiment||'new'} items={rows} existing={info?.experiments.find((item)=>item.id===experiment)}
        busy={busy} save={(id,publication,body)=>void rpc('cfa_analytics_experiment',{p_id:id,p_publication:publication,p_body:body},'Observational experiment saved.')} />
    </div>}
    {tab==='Sources'&&<section className="studio-panel grid gap-4">
      <h2>Analytics sources</h2><p>YouTube · {info?.provider?display(info.provider.readiness):'Configuration required'}</p>
      {!info?.accounts.some((account)=>account.platform==='youtube')&&<p>No connected YouTube channels. <Link className="studio-link" to="/publishing">Open Social Publishing</Link></p>}
      <div className="grid gap-3 sm:grid-cols-2">{info?.accounts.filter((account)=>account.platform==='youtube').map((account)=>{
        const attempts=info.jobs.filter((job)=>job.account_id===account.id)
        const last=attempts[0]
        const success=attempts.find((job)=>job.successful>0&&['completed','partial'].includes(job.state))
        const stale=success&&observedAt-Date.parse(success.updated_at)>3*86400000
        return <article className="grid gap-2 rounded-card border border-line bg-raised p-4" key={account.id}>
          <h3>{account.display_name??'YouTube channel'}</h3>
          <p className="text-sm">{display(account.connection_state)} · {ready(account)?'Analytics consent on record':'Separate analytics consent required'}</p>
          <p className="text-sm text-muted">Last attempted {printedDate(last?.updated_at)} · Last measured sync {printedDate(success?.updated_at)}{stale?' · Stale data':''}</p>
          {last&&<p className="text-sm">{display(last.state)}{last.error_code?' · '+display(last.error_code):''}
            {last.state==='retry_scheduled'?' · Retry after '+printedDate(last.due_at):''}</p>}
          {ready(account)&&<p className="text-xs text-muted">Eligible daily metrics · {Object.values(metricCatalog).map((item)=>item.name).join(', ')}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" disabled={busy||!info.provider} onClick={()=>void oauth(account.id)}>{ready(account)?'Reauthorize analytics':'Authorize analytics'}</button>
            {ready(account)&&<button className="studio-secondary" disabled={busy} onClick={()=>{
              if(window.confirm('Remove CreatorFlowAI analytics access and delete collected measurements for this channel?')){
                setReport(null);setPrior(null);setDetail(null)
                void rpc('cfa_analytics_remove',{p_account:account.id},'Analytics access and collected data removed.')
              }
            }}>Remove analytics data</button>}
            <button className="studio-primary" disabled={busy||!ready(account)||!info.provider}
              onClick={()=>void rpc('cfa_analytics_request',{p_account:account.id,p_id:crypto.randomUUID()},'Analytics synchronization queued.')}>Refresh analytics</button>
          </div>
        </article>
      })}</div>
      <ul className="grid gap-2 text-sm sm:grid-cols-2">{['Instagram','Facebook','TikTok','LinkedIn'].map((name)=><li key={name}>{name} · Unsupported</li>)}</ul>
    </section>}
    {tab==='Report'&&report&&<section className="studio-panel grid gap-3">
      <h2>Creator performance report</h2>
      <p>{brandName} · {filters.start} through {filters.end} · Last retrieval {printedDate(report.synced)}</p>
      <p>Source · YouTube Analytics daily reports. The report includes measured data for confirmed, authorized publications. Choose a calendar month with the custom date range.</p>
      <ol className="list-decimal space-y-2 pl-5">{rows.filter((row)=>row.views!=null).slice(0,5).map((row)=><li key={row.id}>{row.title} · {formatValue(row.views)} views</li>)}</ol>
      <div className="flex flex-wrap gap-2 print:hidden"><button className="studio-secondary" onClick={()=>exportReport('csv',report,filters,brandName)}>Download CSV</button>
        <button className="studio-secondary" onClick={()=>exportReport('json',report,filters,brandName)}>Download JSON</button>
        <button className="studio-primary" onClick={()=>window.print()}>Print report</button>
      </div>
    </section>}
  </div>
}
