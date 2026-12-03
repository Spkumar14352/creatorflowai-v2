import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { serializeSubtitles } from '../production/subtitles'
import type { Clip } from '../production/timeline'
import { requestMediaDownload } from '../production/media'

type Run = {
  id: string; revision: number; plan_hash: string; decision: string | null
  plan: { script: string; profile: string; durationMs: number; storyboard: string; research: string | null; master: string; narration: string
    timeline: Clip[] }
  status: string | null; stage: string | null; attempt: number | null
  export_id: string | null; timeline_id: string | null; asset_id: string | null
  version_id: string | null; checksum: string | null; size_bytes: number | null; final_approval_id: string | null
}
type Snapshot = { enabled: boolean; plans: Run[] }
type Asset = { id: string; mime_type: string; version_no: number; media_assets: { name: string } }
type Storyboard = { id: string; version_no: number }

export function EpisodeProduction({ client, brand, episode, project }: { client: SupabaseClient; brand: string; episode: string; project: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [materials, setMaterials] = useState<{ assets: Asset[]; boards: Storyboard[] } | null>(null)
  const [editing, setEditing] = useState(false)
  const [revision, reload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void client.rpc('cfa_factory_production_status',{p_brand:brand,p_episode:episode}).abortSignal(controller.signal)
      .then(({data,error}) => {
        if (controller.signal.aborted) return
        if (error) setError('Episode production status is unavailable. Verify your access and the staging migration.')
        else setSnapshot(data as Snapshot)
      })
    return () => controller.abort()
  },[client,brand,episode,revision])

  useEffect(() => {
    if (!editing) return
    const controller = new AbortController()
    void Promise.all([
      client.from('asset_versions').select('id,mime_type,version_no,media_assets!inner(name,archived_at)')
        .eq('brand_id',brand).not('verified_at','is',null).is('media_assets.archived_at',null)
        .in('mime_type',['video/mp4','audio/wav']).order('created_at',{ascending:false}).limit(100).abortSignal(controller.signal)
        .overrideTypes<Asset[], {merge:false}>(),
      client.from('blueprint_versions').select('id,version_no').eq('brand_id',brand).eq('project_id',project)
        .not('reviewed_at','is',null).order('version_no',{ascending:false}).limit(30).abortSignal(controller.signal),
    ]).then(([assets,boards]) => {
      if (controller.signal.aborted) return
      if (assets.error || boards.error) setError('Verified inputs could not be loaded.')
      else setMaterials({assets:assets.data,boards:boards.data})
    })
    return () => controller.abort()
  },[client,brand,project,editing])

  async function action(name: string, args: Record<string, unknown>, success: string, withBrand = true) {
    setBusy(true); setError(''); setNotice('')
    try {
      const { error } = await client.rpc(name,withBrand ? {p_brand:brand,...args} : args)
      if (error) {
        setError(error.code==='42501' ? 'A current role, review, or staging workspace approval is required.'
          : error.code==='40001' ? 'An exact input changed. Refresh or prepare and review a new plan.'
            : 'The operation was blocked. Check the reviewed storyboard, exact duration, verified media and enabled profile.')
        return
      }
      if (name==='cfa_factory_prepare_production') setEditing(false)
      setNotice(success)
      reload((value)=>value+1)
    } catch { setError('The production request could not be confirmed. Refresh the record before retrying.') }
    finally { setBusy(false) }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void action('cfa_factory_prepare_production',{
      p_episode:episode,p_storyboard:data.get('storyboard'),p_master:data.get('master'),
      p_narration:data.get('narration'),p_script:data.get('script'),p_profile:data.get('profile'),
    },'Production plan saved for review.')
  }

  async function download(plan: Run) {
    if (!plan.asset_id || !plan.version_id) return
    try {
      const url = await requestMediaDownload(client,brand,plan.asset_id,plan.version_id,AbortSignal.timeout(10000))
      window.location.assign(url)
    } catch { setError('The verified video could not be downloaded. Check media access and try again.') }
  }

  function saveFile(filename: string, contents: string, type: string) {
    const url = URL.createObjectURL(new Blob([contents],{type}))
    const link = document.createElement('a')
    link.href=url
    link.download=filename
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }

  return <section className="grid gap-3 border-t border-current/10 pt-3">
    <h3>Episode production</h3>
    <div className="flex flex-wrap gap-2">
      <button className="studio-secondary" onClick={()=>reload((value)=>value+1)}>Refresh status</button>
      <button className="studio-secondary" onClick={()=>setEditing(!editing)}>{editing?'Close plan editor':'Prepare production plan'}</button>
    </div>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {snapshot&&!snapshot.enabled&&<p>Render submission is blocked until an operator enables this staging workspace.</p>}
    {editing&&<form className="studio-panel grid gap-3" onSubmit={prepare}>
      <p>Use a reviewed storyboard with subtitle text in each scene, a verified MP4 visual master, and verified WAV narration. The files must match the episode duration.</p>
      <label>Script<textarea className="studio-input w-full" name="script" rows={5} required maxLength={12000} /></label>
      <label>Reviewed storyboard<select className="studio-input" name="storyboard" required><option value="">Select a storyboard</option>
        {materials?.boards.map((board)=><option key={board.id} value={board.id}>Revision {board.version_no}</option>)}</select></label>
      {(['master','narration'] as const).map((type)=><label key={type}>{type==='master'?'Visual master':'Narration'}
        <select className="studio-input" name={type} required><option value="">Select verified media</option>
          {materials?.assets.filter((item)=>item.mime_type===(type==='master'?'video/mp4':'audio/wav')).map((item)=>
            <option key={item.id} value={item.id}>{item.media_assets.name} · v{item.version_no}</option>)}</select></label>)}
      <label>Render profile<select className="studio-input" name="profile"><option value="portrait-720">Portrait 720</option>
        <option value="landscape-720">Landscape 720</option><option value="square-720">Square 720</option></select></label>
      <button className="studio-primary justify-self-start" disabled={busy||!materials}>Save plan for review</button>
    </form>}
    {snapshot?.plans.map((run)=><details className="studio-panel" key={run.id}>
      <summary>Revision {run.revision} · {run.stage?.replaceAll('_',' ') || run.decision || 'Waiting for review'}</summary>
      <div className="grid gap-2">
        <p>{run.plan.profile} · {run.plan.durationMs/1000}s · 0 generation credits</p>
        <p className="break-all">Plan SHA-256 {run.plan_hash}</p>
        <p className="whitespace-pre-wrap">{run.plan.script}</p>
        <ol className="list-decimal ps-5">{run.plan.timeline.filter((cue)=>cue.track==='subtitles').map((cue)=>
          <li key={cue.id}>{cue.startMs/1000}s · {cue.text}</li>)}</ol>
        <div className="flex flex-wrap gap-2">
          <button className="studio-secondary" disabled={busy} onClick={()=>void action('cfa_factory_review_production',{
            p_plan:run.id,p_hash:run.plan_hash,p_decision:run.decision==='approved'?'revoked':'approved',
          },run.decision==='approved'?'Plan approval revoked.':'Exact plan approved.')}>{run.decision==='approved'?'Revoke approval':'Approve exact plan'}</button>
          {snapshot.enabled&&run.decision==='approved'&&(!run.export_id||run.status==='failed')&&<button className="studio-primary"
            disabled={busy||(run.attempt??0)>=3} onClick={()=>void action('cfa_factory_queue_production',{
              p_plan:run.id,p_hash:run.plan_hash,p_retry:run.status==='failed',
            },'Render submitted to the existing queue.')}>{run.export_id?'Retry render':'Assemble timeline and queue render'}</button>}
          {run.stage==='queued'&&<button className="studio-secondary" disabled={busy}
            onClick={()=>void action('cfa_profile_render_cancel',{p_export:run.export_id},'Queued render cancelled.',false)}>Cancel queued render</button>}
        </div>
        {run.checksum&&<>
          <p className="break-all">Verified MP4 SHA-256 {run.checksum} · {run.size_bytes} bytes</p>
          <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" onClick={()=>void download(run)}>Download verified MP4</button>
            <button className="studio-secondary" onClick={()=>saveFile('episode.srt',serializeSubtitles(run.plan.timeline,'srt'),'text/plain;charset=utf-8')}>Download subtitle cues</button>
            <button className="studio-secondary" onClick={()=>saveFile('episode-manifest.json',JSON.stringify({
              export:run.export_id,version:run.version_id,checksum:run.checksum,bytes:run.size_bytes,planHash:run.plan_hash,
              timeline:run.timeline_id,research:run.plan.research,storyboard:run.plan.storyboard,finalApproval:run.final_approval_id,
            },null,2),'application/json')}>Download checksum manifest</button>
          </div>
          <Link to="/approvals">{run.final_approval_id?'View exact export approval':'Open Approval Center for final review'}</Link>
        </>}
        {run.stage==='reconciliation'&&<p>The renderer exhausted its attempts. Check the existing Render Queue before planning another run.</p>}
      </div>
    </details>)}
  </section>
}
