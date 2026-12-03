import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'

type Props = { client: SupabaseClient; brand: string; series: {series_id:string;name:string}[];
  schedules:{id:string;series_id:string;enabled:boolean;format:string}[] }
type Policy = {series_id:string;revision:number;mode:string;enabled:boolean;formats:string[];max_daily:number;max_weekly:number;
  max_open:number;missed:string;starts_on:string;ends_on:string|null}
type Run = {schedule_id:string;local_date:string;series_id:string;policy_revision:number;origin:string;stage:string;reason:string|null;
  episode_id:string|null;workflow_id:string|null;export_id:string|null}
type Observation = {publication:string;topic:string;early:number;late:number;ids:string[]}
type Insight = {start:string;end:string;evidence:Observation[]}
type Expected = {id:string;expected_at:string|null}
const modes = {manual:'Manual',editorial:'Editorial planning',assisted:'Assisted production',provider_free:'Provider-free production'}
const stageLabel=(value:string)=>value.replaceAll('_',' ')

export function Automation({client,brand,series,schedules}:Props) {
  const [revision,refresh]=useState(0)
  const [selected,setSelected]=useState('')
  const [mode,setMode]=useState<'automation'|'intelligence'>('automation')
  const [data,setData]=useState<{policies:Policy[];runs:Run[];expected:Expected[]}|null>(null)
  const [insight,setInsight]=useState<Insight|null>(null)
  const [failure,setFailure]=useState('')
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const policy=data?.policies.find((item)=>item.series_id===selected)

  useEffect(()=>{
    const abort=new AbortController()
    void Promise.all([
      client.from('factory_automation_policies').select('*').eq('brand_id',brand).order('revision',{ascending:false}).limit(200).abortSignal(abort.signal),
      client.from('factory_automation_runs').select('*').eq('brand_id',brand).order('local_date',{ascending:false}).limit(100).abortSignal(abort.signal),
      client.rpc('cfa_factory_schedule_forecast',{p_brand:brand}).abortSignal(abort.signal),
    ]).then(([policies,runs,expected])=>{
      if(abort.signal.aborted)return
      if(policies.error||runs.error||expected.error)setFailure('Automation records are unavailable. Verify the staging migration and your access.')
      else setData({policies:policies.data,runs:runs.data,expected:expected.data??[]})
    })
    return ()=>abort.abort()
  },[client,brand,revision])

  async function write(name:string,args:Record<string,unknown>,confirmed:string) {
    setBusy(true);setFailure('');setStatus('')
    try{
      const {error}=await client.rpc(name,{p_brand:brand,...args})
      if(error)throw error
      setStatus(confirmed);refresh((value)=>value+1)
    }catch{setFailure('The operation was blocked. Check the current role, policy revision and staging configuration.')}
    finally{setBusy(false)}
  }

  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input=new FormData(event.currentTarget)
    const formats=input.getAll('formats')
    void write('cfa_factory_save_automation',{
      p_series:selected,p_expected:policy?.revision??0,p_mode:input.get('mode'),p_enabled:input.has('enabled'),p_formats:formats,
      p_daily:Number(input.get('daily')),p_weekly:Number(input.get('weekly')),p_open:Number(input.get('open')),
      p_missed:input.get('missed'),p_start:input.get('starts'),p_end:input.get('ends')||null,
    },'Automation policy revision saved.')
  }

  async function loadIntelligence() {
    setBusy(true);setFailure('');setInsight(null)
    try{
      const {data,error}=await client.rpc('cfa_factory_intelligence',{p_brand:brand,p_series:selected})
      if(error)throw error
      setInsight(data)
    }catch{setFailure('Authorized analytics observations are unavailable.')}
    finally{setBusy(false)}
  }

  return <section className="studio-panel grid gap-4">
    <h2>Automation Center</h2>
    <nav className="flex flex-wrap gap-2" aria-label="Automation tools">
      <button className="studio-secondary" aria-pressed={mode==='automation'} onClick={()=>setMode('automation')}>Policies and history</button>
      <button className="studio-secondary" aria-pressed={mode==='intelligence'} onClick={()=>setMode('intelligence')}>Content intelligence</button>
      <Link className="studio-secondary" to="/planner">Content Planner</Link>
    </nav>
    <label className="grid gap-1">Automation series<select className="studio-input" value={selected}
      onChange={(event)=>{setSelected(event.target.value);setInsight(null)}}>
      <option value="">Select a series</option>{series.map((item)=><option key={item.series_id} value={item.series_id}>{item.name}</option>)}
    </select></label>
    {failure&&<p role="alert">{failure}</p>}{status&&<p role="status">{status}</p>}
    {mode==='automation'&&data&&selected&&<>
      <form key={selected+':'+(policy?.revision??0)} className="grid gap-3" onSubmit={save}>
        <h3>Series policy {policy? '· revision '+policy.revision:''}</h3>
        <p>Provider-free production can queue the existing renderer after exact human approval. Paid generation and publication require their existing approvals.</p>
        <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
          <label>Automation mode<select className="studio-input" name="mode" defaultValue={policy?.mode??'manual'}>
            {Object.entries(modes).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
          <label><input type="checkbox" name="enabled" defaultChecked={policy?.enabled}/> Enable this staging policy</label>
          <fieldset><legend>Eligible formats</legend>
            {['short','long'].map((format)=><label key={format}><input type="checkbox" name="formats" value={format}
              defaultChecked={policy?.formats.includes(format)??format==='short'}/> {format} </label>)}
          </fieldset>
          <label>Missed occurrence<select className="studio-input" name="missed" defaultValue={policy?.missed??'skip'}>
            <option value="skip">Skip</option><option value="record">Record missed run</option></select></label>
          <label>Policy start<input className="studio-input" type="date" name="starts" required defaultValue={policy?.starts_on}/></label>
          <label>Policy end<input className="studio-input" type="date" name="ends" defaultValue={policy?.ends_on??undefined}/></label>
          <label>Episodes per local day<input className="studio-input" type="number" min={1} max={10} name="daily" required defaultValue={policy?.max_daily??1}/></label>
          <label>Episodes per local week<input className="studio-input" type="number" min={1} max={30} name="weekly" required defaultValue={policy?.max_weekly??3}/></label>
          <label>Open scheduled episodes<input className="studio-input" type="number" min={1} max={20} name="open" required defaultValue={policy?.max_open??1}/></label>
        </fieldset>
        <button className="studio-primary justify-self-start" disabled={busy}>Save policy revision</button>
      </form>
      <ul className="grid gap-2">{schedules.filter((s)=>s.series_id===selected).map((schedule)=>{
        const expected=data.expected.find((item)=>item.id===schedule.id)?.expected_at
        return <li className="grid gap-2" key={schedule.id}>
          <p>{schedule.format} · {expected?'Next expected '+new Date(expected).toLocaleString():'No upcoming scheduled run'}</p>
          {schedule.enabled&&<button disabled={busy} className="studio-secondary justify-self-start"
            onClick={()=>void write('cfa_factory_run_today',{p_schedule:schedule.id},'Today’s occurrence is recorded.')}>Run once today</button>}
        </li>
      })}</ul>
      <div className="flex flex-wrap items-center gap-2">
        <h3>Production history</h3><button className="studio-secondary" onClick={()=>refresh((value)=>value+1)}>Refresh history</button>
      </div>
      <ul className="grid gap-2">{data.runs.filter((item)=>item.series_id===selected).map((run)=><li className="grid gap-2" key={run.schedule_id+run.local_date}>
        <p>{run.local_date} · {run.origin} · {stageLabel(run.stage)} · Policy revision {run.policy_revision}</p>
        {run.reason&&<p className="text-muted">{stageLabel(run.reason)}</p>}
        {run.episode_id&&<Link to="/content-factory/pipeline">Open production pipeline</Link>}
        {!['completed','skipped','cancelled'].includes(run.stage)&&<button disabled={busy} className="studio-secondary justify-self-start"
          onClick={()=>void write('cfa_factory_cancel_occurrence',{p_schedule:run.schedule_id,p_day:run.local_date},'Occurrence cancelled.')}>Cancel occurrence</button>}
      </li>)}</ul>
    </>}
    {mode==='intelligence'&&<>
      <p>Compares daily views for the same confirmed publication over two seven-day windows. Missing days don’t count as zero.</p>
      <button className="studio-secondary justify-self-start" disabled={!selected||busy} onClick={()=>void loadIntelligence()}>Load available evidence</button>
      {insight&&<p>{insight.start} to {insight.end} · Pacific reporting dates</p>}
      {insight&&!insight.evidence.length&&<p>Insufficient authorized daily observations.</p>}
      {insight?.evidence.map((item)=><article className="grid gap-1" key={item.publication}>
        <h3>{item.topic}</h3><p>First week {item.early} views · Second week {item.late} views · {item.ids.length} daily measurements</p>
        <button className="studio-secondary justify-self-start" disabled={busy} onClick={()=>void write('cfa_factory_propose_followup',{
          p_series:selected,p_publication:item.publication,p_end:insight.end,
        },'Follow-up proposal is available in Topic Discovery.')}>Propose editorial follow-up</button>
      </article>)}
    </>}
  </section>
}
