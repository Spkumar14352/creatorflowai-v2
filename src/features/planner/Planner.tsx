import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Project } from '../studio/data'
import { formats } from '../studio/data'
import { publishingStates } from '../publishing/metadata'
import { addDays, daysFor, localParts, toInstant } from './dates'

type Item = { id: string; title: string; description: string; platform: string | null; content_format: string | null; project_id: string | null
  campaign_id: string | null; planned_at: string | null; deadline_at: string | null; timezone: string; status: string; production_stage: string | null }
type Campaign = { id: string; name: string; objective: string | null; starts_on: string | null; ends_on: string | null; archived_at: string | null }
const stages = { idea:'Idea',researching:'Researching',scriptwriting:'Scriptwriting',in_production:'In production',
  editing:'Editing',ready_for_review:'Ready for review',planned:'Planned' }
const platforms = ['YouTube','Instagram','TikTok','LinkedIn','Other']
const defaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = [...new Set([defaultZone,'UTC','Asia/Kolkata','America/New_York','America/Los_Angeles','Europe/London',
  ...Intl.supportedValuesOf('timeZone')])]
const empty = (timezone: string) => ({ id:'', title:'',description:'',platform:'',content_format:'', project_id:'',
  campaign_id:'',planned:'',deadline:'',timezone,stage:'idea' })
const emptyCampaign = { id:'',name:'',objective:'',start:'',end:'' }

export function Planner({ client, brandId, projects, initialZone=defaultZone }: { client: SupabaseClient; brandId: string; projects: Project[]; initialZone?:string }) {
  const [params] = useSearchParams()
  const [zone,setZone] = useState(initialZone)
  const [date,setDate] = useState(() => localParts(new Date(),initialZone).slice(0,10))
  const [view,setView] = useState<'month'|'week'|'list'|'inbox'>('month')
  const [items,setItems] = useState<Item[] | null>(null)
  const [publishing,setPublishing] = useState<Record<string,string>>({})
  const [campaigns,setCampaigns] = useState<Campaign[]>([])
  const [draft,setDraft] = useState(() => empty(initialZone))
  const [campaign,setCampaign] = useState(emptyCampaign)
  const [platform,setPlatform] = useState('')
  const [format,setFormat] = useState('')
  const [campaignFilter,setCampaignFilter] = useState('')
  const [repeat,setRepeat] = useState(0)
  const [busy,setBusy] = useState(false)
  const [revision,setRevision] = useState(0)
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const days = daysFor(date,view==='week'?'week':'month')

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      client.from('planner_items').select('id,title,description,platform,content_format,project_id,campaign_id,planned_at,deadline_at,timezone,status,production_stage')
        .eq('brand_id',brandId).order('created_at',{ascending:false}).limit(300).abortSignal(controller.signal)
        .overrideTypes<Item[],{merge:false}>(),
      client.from('campaigns').select('id,name,objective,starts_on,ends_on,archived_at')
        .eq('brand_id',brandId).order('name').abortSignal(controller.signal).overrideTypes<Campaign[],{merge:false}>(),
      client.from('publishing_jobs').select('planner_item_id,status').eq('brand_id',brandId)
        .not('planner_item_id','is',null).order('created_at',{ascending:false}).limit(300).abortSignal(controller.signal),
    ]).then(([events, groups, jobs]) => {
      if (controller.signal.aborted) return
      if (events.error || groups.error) setError('Could not load planning records. Confirm the migration and retry.')
      else {
        setItems(events.data)
        const latest:Record<string,string> = {}
        for(const job of jobs.data??[]) {
          if(job.planner_item_id && !latest[job.planner_item_id]) latest[job.planner_item_id]=job.status
        }
        setPublishing(latest)
        setCampaigns(groups.data)
      }
    }, () => { if (!controller.signal.aborted) setError('Could not load planning records.') })
    return () => controller.abort()
  },[brandId,client,revision])

  function edit(item: Item, duplicate = false) {
    setRepeat(0)
    const timezone = item.timezone || zone
    setDraft({ id:duplicate?crypto.randomUUID():item.id,title:duplicate?item.title+' (copy)':item.title,
      description:item.description,platform:item.platform??'',content_format:item.content_format??'',project_id:item.project_id??'',
      campaign_id:item.campaign_id??'',planned:item.planned_at?localParts(new Date(item.planned_at),timezone):'',
      deadline:item.deadline_at?localParts(new Date(item.deadline_at),timezone):'',timezone,stage:item.production_stage??'idea' })
  }

  async function run(action: () => PromiseLike<{error: unknown}>, message: string) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const { error } = await action()
      if (error) throw error
      setStatus(message)
      setRevision((value)=>value+1)
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update planning records. Check access and inputs.')
      return false
    } finally { setBusy(false) }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const id = draft.id || crypto.randomUUID()
    setDraft({...draft,id})
    void run(() => client.rpc('cfa_write_planner',{
      p_brand:brandId,p_id:id,p_action:'save',p_title:draft.title,p_description:draft.description,
      p_project:draft.project_id||null,p_campaign:draft.campaign_id||null,p_platform:draft.platform,
      p_format:draft.content_format,p_planned:toInstant(draft.planned,draft.timezone),
      p_deadline:toInstant(draft.deadline,draft.timezone),p_timezone:draft.timezone,p_stage:draft.stage,p_repeat:repeat,
    }),'Planning item saved.')
  }

  function reschedule(item: Item, newDay: string) {
    if (busy || item.status==='published') return
    const time = item.planned_at ? localParts(new Date(item.planned_at),zone).slice(11) : '09:00'
    void run(() => client.rpc('cfa_write_planner',{p_brand:brandId,p_id:item.id,p_action:'reschedule',
      p_planned:toInstant(newDay+'T'+time,zone)}),'Planned date updated.')
  }

  function saveCampaign(archive=false) {
    const id=campaign.id || crypto.randomUUID()
    setCampaign({...campaign,id})
    void run(()=>client.rpc('cfa_write_campaign',{p_brand:brandId,p_id:id,p_name:campaign.name,
      p_objective:campaign.objective,p_start:campaign.start||null,p_end:campaign.end||null,p_archive:archive}),
    archive?'Campaign archived.':'Campaign saved.')
  }

  const visible=(items??[]).filter((item)=>(!platform||item.platform===platform)&&(!format||item.content_format===format)
    &&(!campaignFilter||item.campaign_id===campaignFilter))
  const imported=items?.find((item)=>item.id===params.get('item'))
  const published=draft.id && items?.some((item)=>item.id===draft.id && item.status==='published')
  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-center justify-between gap-4"><h1>Content Planner</h1>
      <button className="studio-primary" onClick={()=>{setDraft(empty(zone));setRepeat(0)}}>New planning item</button></header>
    {error && <p className="studio-panel" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {imported && <p className="studio-panel">Assistant handoff · <button className="studio-link" onClick={()=>edit(imported)}>{imported.title}</button></p>}
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid min-w-0 gap-3">
        <section className="studio-panel flex flex-wrap items-end gap-3" aria-label="Calendar filters">
          {(['month','week','list','inbox'] as const).map((mode)=><button key={mode} className={view===mode?'studio-primary capitalize':'studio-secondary capitalize'}
            onClick={()=>setView(mode)} aria-pressed={view===mode}>{mode}</button>)}
          <label>Calendar date<input type="date" value={date} onChange={(e)=>{if(e.target.value)setDate(e.target.value)}} /></label>
          <label>Calendar time zone<select value={zone} onChange={(e)=>setZone(e.target.value)}>{[...new Set([initialZone,zone,draft.timezone,...zones])].map((item)=><option key={item}>{item}</option>)}</select></label>
          <label>Filter platform<select value={platform} onChange={(e)=>setPlatform(e.target.value)}><option value="">All</option>
            {platforms.map((item)=><option key={item}>{item}</option>)}</select></label>
          <label>Filter format<select value={format} onChange={(e)=>setFormat(e.target.value)}><option value="">All</option>
            {Object.entries(formats).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
          <label>Filter campaign<select value={campaignFilter} onChange={(e)=>setCampaignFilter(e.target.value)}><option value="">All</option>
            {campaigns.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        </section>
        {!items && <section className="studio-panel">{error?<button className="studio-secondary" onClick={()=>{setError('');setRevision((n)=>n+1)}}>Retry</button>
          :<p role="status">Loading calendar…</p>}</section>}
        {items && (view==='month'||view==='week') && <section className="studio-panel grid gap-3">
          <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" onClick={()=>setDate(addDays(view==='month'?date.slice(0,7)+'-01':date,view==='month'?-1:-7))}>Previous</button>
            <button className="studio-secondary" onClick={()=>setDate(addDays(view==='month'?date.slice(0,7)+'-01':date,view==='month'?32:7))}>Next</button>
            <h2 className="self-center">{view==='month'?date.slice(0,7):days[0]+' to '+days.at(-1)}</h2>
          </div>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-7">
            {days.map((day)=><div key={day} className="min-h-20 min-w-0 rounded-control border border-line p-2"
              onDragOver={(event)=>event.preventDefault()} onDrop={(event)=>{
                event.preventDefault()
                const item=items.find((row)=>row.id===event.dataTransfer.getData('text/cfa-planner'))
                if(item)reschedule(item,day)
              }}>
              <button className="studio-link text-xs" aria-label={'New item on '+day} onClick={()=>{
                setDraft({...empty(zone),planned:day+'T09:00'});setRepeat(0)
              }}>{day.slice(5)}</button>
              {visible.filter((item)=>item.planned_at&&localParts(new Date(item.planned_at),zone).startsWith(day)).map((item)=><button
                draggable={item.status!=='published'} key={item.id} onDragStart={(event)=>event.dataTransfer.setData('text/cfa-planner',item.id)}
                className="block w-full break-words rounded-control bg-raised p-1 text-left text-xs" onClick={()=>edit(item)}>{item.title}</button>)}
            </div>)}
          </div>
        </section>}
        {items && (view==='list'||view==='inbox') && <section className="studio-panel grid gap-2">
          <h2>{view==='inbox'?'Idea inbox':'Planning list'}</h2>
          {!visible.some((item)=>view==='list'||!item.planned_at) && <p className="text-sm text-muted">No matching items.</p>}
          {visible.filter((item)=>view==='list'||!item.planned_at).map((item)=><div key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-2">
            <button className="studio-link break-words" onClick={()=>edit(item)}>{item.title}</button>
            <span className="text-sm text-muted">{item.status==='published'?'Published record':stages[item.production_stage as keyof typeof stages]??item.status}
              {item.planned_at?' · '+localParts(new Date(item.planned_at),zone).replace('T',' '):''}</span>
            <button className="studio-secondary" onClick={()=>edit(item,true)}>Duplicate</button>
          </div>)}
        </section>}
      </div>
      <div className="grid min-w-0 gap-4">
        <form className="studio-panel grid gap-3" onSubmit={save}>
          <h2>Planning details</h2>
          {draft.project_id&&draft.id&&items?.some((item)=>item.id===draft.id)&&<Link className="studio-link"
            to={`/publishing?planner=${encodeURIComponent(draft.id)}`}>Open social publishing</Link>}
          {publishing[draft.id]&&<p className="text-sm text-muted">Publishing status · {publishingStates[publishing[draft.id]]??publishing[draft.id]}</p>}
          {draft.project_id&&<Link className="studio-link" to={`/analytics?project=${encodeURIComponent(draft.project_id)}`}>View project performance</Link>}
          {draft.project_id&&<Link className="studio-link" to={`/approvals?project=${encodeURIComponent(draft.project_id)}`}>Open project approvals</Link>}
          <fieldset className="grid gap-3" disabled={busy||Boolean(published)}>
            <label>Content title<input required maxLength={160} value={draft.title} onChange={(e)=>setDraft({...draft,title:e.target.value})} /></label>
            <label>Description<textarea rows={3} value={draft.description} onChange={(e)=>setDraft({...draft,description:e.target.value})} /></label>
            <label>Project<select value={draft.project_id} onChange={(e)=>setDraft({...draft,project_id:e.target.value})}>
              <option value="">None</option>{projects.filter((item)=>!item.archived_at).map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Campaign<select value={draft.campaign_id} onChange={(e)=>setDraft({...draft,campaign_id:e.target.value})}>
              <option value="">None</option>{campaigns.filter((item)=>!item.archived_at||item.id===draft.campaign_id).map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Platform<select value={draft.platform} onChange={(e)=>setDraft({...draft,platform:e.target.value})}>
                <option value="">None</option>{platforms.map((item)=><option key={item}>{item}</option>)}</select></label>
              <label>Format<select value={draft.content_format} onChange={(e)=>setDraft({...draft,content_format:e.target.value})}>
                <option value="">None</option>{Object.entries(formats).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
            </div>
            <label>Production status<select value={draft.stage} onChange={(e)=>setDraft({...draft,stage:e.target.value})}>
              {Object.entries(stages).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
            <label>Item time zone<select value={draft.timezone} onChange={(e)=>setDraft({...draft,timezone:e.target.value})}>{[...new Set([initialZone,zone,draft.timezone,...zones])].map((item)=><option key={item}>{item}</option>)}</select></label>
            <label>Planned publication<input type="datetime-local" value={draft.planned} onChange={(e)=>setDraft({...draft,planned:e.target.value})} /></label>
            <label>Production deadline<input type="datetime-local" value={draft.deadline} onChange={(e)=>setDraft({...draft,deadline:e.target.value})} /></label>
            <label>Repeat weekly (additional occurrences)<input type="number" min={0} max={12} value={repeat}
              onChange={(e)=>setRepeat(Number(e.target.value))} /></label>
            <button className="studio-primary">Save item</button>
            {draft.id && items?.some((item)=>item.id===draft.id) && <button type="button" className="studio-secondary" onClick={()=>{
              if(window.confirm('Delete this planning item?')) void run(()=>client.rpc('cfa_write_planner',{
                p_brand:brandId,p_id:draft.id,p_action:'delete',
              }), 'Item deleted.').then((deleted)=>{if(deleted)setDraft(empty(zone))})
            }}>Delete item</button>}
          </fieldset>
          {published && <p>Published records are read-only.</p>}
        </form>
        <form className="studio-panel grid gap-3" onSubmit={(event)=>{event.preventDefault();saveCampaign()}}>
          <h2>Campaigns</h2>
          <label>Edit campaign<select value={campaign.id} onChange={(e)=>{
            const row=campaigns.find((item)=>item.id===e.target.value)
            setCampaign(row?{id:row.id,name:row.name,objective:row.objective??'',start:row.starts_on??'',end:row.ends_on??''}:emptyCampaign)
          }}><option value="">New campaign</option>{campaigns.map((item)=><option key={item.id} value={item.id}>{item.name}{item.archived_at?' (archived)':''}</option>)}</select></label>
          <label>Campaign name<input required maxLength={120} value={campaign.name} onChange={(e)=>setCampaign({...campaign,name:e.target.value})} /></label>
          <label>Objective<textarea value={campaign.objective} onChange={(e)=>setCampaign({...campaign,objective:e.target.value})} /></label>
          <label>Starts<input type="date" value={campaign.start} onChange={(e)=>setCampaign({...campaign,start:e.target.value})} /></label>
          <label>Ends<input type="date" value={campaign.end} onChange={(e)=>setCampaign({...campaign,end:e.target.value})} /></label>
          <button className="studio-secondary" disabled={busy}>Save campaign</button>
          {campaigns.some((item)=>item.id===campaign.id&&!item.archived_at) && <button type="button" className="studio-secondary" disabled={busy}
            onClick={()=>saveCampaign(true)}>Archive campaign</button>}
        </form>
      </div>
    </div>
  </div>
}
