import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'

type RenderJob = { export_id:string; profile:string; fps:string; language:string; timeline_version_id:string;
  project_id:string; project_name:string; stage:string; attempts:number; updated_at:string }
export function RenderJobs({client,brandId}:{client:SupabaseClient;brandId:string}) {
  const [jobs,setJobs]=useState<RenderJob[]|null>(null)
  const [scope,filter]=useState('')
  const [search,setSearch]=useState('')
  const [revision,refresh]=useState(0)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const request=new AbortController()
    void client.rpc('cfa_profile_render_list',{p_brand:brandId}).abortSignal(request.signal).then(({data,error})=>{
      if(request.signal.aborted)return
      if(!error)setJobs(data as RenderJob[])
    })
    return ()=>request.abort()
  },[client,brandId,revision])
  if(!jobs)return null
  const visible=jobs.filter((job)=>(!scope||scope===job.stage)&&
    (job.project_name+' '+job.profile+' '+job.language).toLowerCase().includes(search.trim().toLowerCase()))
  async function cancel(id:string) {
    setBusy(true)
    const {error}=await client.rpc('cfa_profile_render_cancel',{p_export:id})
    setMessage(error?'Cancellation unavailable. Check access and the latest queue state.':'Queued render cancelled.')
    setBusy(false);refresh((value)=>value+1)
  }
  return <section className="studio-panel grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2>Profile renders</h2>
      <button className="studio-secondary" onClick={()=>refresh((value)=>value+1)}>Refresh renders</button></div>
    <div className="flex flex-wrap gap-3">
      <label>Find project, profile or language<input value={search} onChange={(event)=>setSearch(event.target.value)} /></label>
      <label>Stage<select value={scope} onChange={(event)=>filter(event.target.value)}>
        <option value="">All stages</option>{[...new Set(jobs.map((job)=>job.stage))].map((stage)=>
          <option key={stage} value={stage}>{stage.replaceAll('_',' ')}</option>)}
      </select></label>
    </div>
    {message&&<p role="status">{message}</p>}
    {visible.length===0?<p className="text-sm text-muted">No matching profile renders.</p>:<ul className="divide-y divide-line">
      {visible.map((job)=><li className="grid gap-1 py-3" key={job.export_id}>
        <Link className="studio-link w-fit" to={'/projects/'+job.project_id}>{job.project_name}</Link>
        <p>{job.profile} · {job.fps} fps · {job.language} · {job.stage.replaceAll('_',' ')}</p>
        <p className="break-all text-sm text-muted">Timeline {job.timeline_version_id} · {job.attempts} attempts · {new Date(job.updated_at).toLocaleString()}</p>
        {job.stage==='queued'&&<button className="studio-secondary w-fit" disabled={busy} onClick={()=>void cancel(job.export_id)}>Cancel queued render</button>}
        {job.stage==='completed'&&<Link className="studio-link w-fit" to="/exports">Open Export Center</Link>}
      </li>)}
    </ul>}
  </section>
}
