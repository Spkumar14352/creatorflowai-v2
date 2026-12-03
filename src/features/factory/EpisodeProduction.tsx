import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { serializeSubtitles } from '../production/subtitles'
import type { Clip } from '../production/timeline'
import { requestMediaDownload } from '../production/media'

type Run = {
  id: string; revision: number; plan_hash: string; decision: string | null
  plan: { script: string; profile: string; durationMs: number; storyboard: string; research: string | null; master: string; narration: string
    mode?: string; timeline: Clip[] }
  artifacts?: Record<string,{version:string; asset:string; checksum:string;bytes:number;approved:boolean}> | null
  sources?: {title:string;url:string}[]
  seo?: {id:string;content:Record<string,unknown>} | null
  status: string | null; stage: string | null; attempt: number | null
  export_id: string | null; timeline_id: string | null; asset_id: string | null
  version_id: string | null; checksum: string | null; size_bytes: number | null; final_approval_id: string | null
}
type Snapshot = { enabled: boolean; plans: Run[] }
type Asset = { id: string; mime_type: string; version_no: number; media_assets: { name: string } }
type Storyboard = { id: string; version_no: number }
type Scene = { scene_id:string; blueprint_version_id:string; position:number; duration_ms:number }
type SceneJob = { id:string; job_type:string; blueprint_version_id:string; scene_id:string; status:string; output_version_id:string | null }
type TextJob = { job_id:string;task:string; status:string;stage:string|null;body:string|null;body_hash:string|null;model:string|null;reviewed_at:string|null }

export function EpisodeProduction({ client, brand, episode, project }: { client: SupabaseClient; brand: string; episode: string; project: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [materials, setMaterials] = useState<{ assets: Asset[]; boards: Storyboard[]; scenes:Scene[]; jobs:SceneJob[]; seo:{id:string;version_no:number}[] } | null>(null)
  const [assembly,setAssembly]=useState('scenes')
  const [board,setBoard]=useState('')
  const [script,setScript]=useState('')
  const [textJobs,setTextJobs]=useState<TextJob[]>([])
  const scenes=materials?.scenes.filter((item)=>item.blueprint_version_id===board)??[]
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
    void client.rpc('cfa_factory_text_status',{p_brand:brand,p_episode:episode}).abortSignal(controller.signal)
      .then(({data,error})=>{if(!controller.signal.aborted&&!error&&Array.isArray(data))setTextJobs(data)})
    return () => controller.abort()
  },[client,brand,episode,revision])

  useEffect(() => {
    if (!editing) return
    const controller = new AbortController()
    void Promise.all([
      client.from('asset_versions').select('id,mime_type,version_no,media_assets!inner(name,archived_at)')
        .eq('brand_id',brand).not('verified_at','is',null).is('media_assets.archived_at',null)
        .in('mime_type',['video/mp4','audio/wav','image/png','image/jpeg','image/webp']).order('created_at',{ascending:false}).limit(100).abortSignal(controller.signal)
        .overrideTypes<Asset[], {merge:false}>(),
      client.from('blueprint_versions').select('id,version_no').eq('brand_id',brand).eq('project_id',project)
        .not('reviewed_at','is',null).order('version_no',{ascending:false}).limit(30).abortSignal(controller.signal),
      client.from('blueprint_scenes').select('scene_id,blueprint_version_id,position,duration_ms')
        .eq('brand_id',brand).eq('project_id',project).order('position').limit(500).abortSignal(controller.signal),
      client.from('generation_jobs').select('id,job_type,blueprint_version_id,scene_id,status,output_version_id')
        .eq('brand_id',brand).eq('project_id',project).or('scene_id.not.is.null,job_type.eq.audio_narration').order('created_at',{ascending:false}).limit(100).abortSignal(controller.signal),
      client.from('seo_packages').select('id,version_no').eq('brand_id',brand).eq('project_id',project).order('version_no',{ascending:false}).limit(30).abortSignal(controller.signal),
    ]).then(([assets,boards,scenes,jobs,seo]) => {
      if (controller.signal.aborted) return
      if (assets.error || boards.error || scenes.error || jobs.error || seo.error) setError('Verified inputs could not be loaded.')
      else setMaterials({assets:assets.data,boards:boards.data,scenes:scenes.data,jobs:jobs.data,seo:seo.data})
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
      if (name==='cfa_factory_prepare_production'||name==='cfa_factory_prepare_scenes') setEditing(false)
      setNotice(success)
      reload((value)=>value+1)
    } catch { setError('The production request could not be confirmed. Refresh the record before retrying.') }
    finally { setBusy(false) }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const sceneInput=scenes.map((item)=>{
      const [asset,job]=String(data.get(item.scene_id)??'').split(':')
      return {scene:item.scene_id,asset,job:job||null,offsetMs:Number(data.get(item.scene_id+'-offset')||0)}
    })
    const [narration,narrationJob]=String(data.get('narration')??'').split(':')
    void action(assembly==='scenes'?'cfa_factory_prepare_scenes':'cfa_factory_prepare_production',{
      p_episode:episode,p_storyboard:data.get('storyboard'),
      ...(assembly==='scenes'?{p_scenes:sceneInput,p_seo:data.get('seo')||null,p_narration_job:narrationJob||null}:{p_master:data.get('master')}),
      p_narration:narration,p_script:data.get('script'),p_profile:data.get('profile'),
    },'Production plan saved for review.')
  }

  async function download(plan: Run) {
    if (!plan.asset_id || !plan.version_id) return
    try {
      const url = await requestMediaDownload(client,brand,plan.asset_id,plan.version_id,AbortSignal.timeout(10000))
      window.location.assign(url)
    } catch { setError('The verified video could not be downloaded. Check media access and try again.') }
  }

  async function downloadDerivative(artifact: {asset:string;version:string}) {
    try {window.location.assign(await requestMediaDownload(client,brand,artifact.asset,artifact.version,AbortSignal.timeout(10000)))}
    catch {setError('The requested artifact is unavailable.')}
  }

  async function saveStoryboard(event:FormEvent<HTMLFormElement>,jobId:string) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    try {
      const scenes=JSON.parse(String(form.get('scenes')??''))
      if(!Array.isArray(scenes))throw new Error()
      const {data,error}=await client.from('blueprint_versions').select('id').eq('brand_id',brand).eq('project_id',project)
        .order('version_no',{ascending:false}).limit(1).maybeSingle()
      if(error)throw error
      await action('cfa_factory_save_storyboard_draft',{p_episode:episode,p_job:jobId,p_base:data?.id??null,
        p_scenes:scenes.map((scene)=>({...scene,key:scene?.key??crypto.randomUUID()}))},'Editable storyboard draft saved. Review it in Storyboard Editor.')
    } catch {setError('Enter a JSON array of scene drafts with valid duration and descriptions.')}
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
    <details className="studio-panel"><summary>Script and storyboard execution</summary>
      <Link to={'/assistant?project='+project+'&episode='+episode}>Open episode text execution</Link>
      {!textJobs.length&&<p>No associated text requests yet.</p>}
      {textJobs.map((job)=><details key={job.job_id}>
        <summary>{job.task==='script'?'Script':'Storyboard'} · {(job.stage??job.status).replaceAll('_',' ')} · {job.model??'Model unavailable'}</summary>
        {job.body&&<p className="whitespace-pre-wrap">{job.body}</p>}
        {job.task==='script'&&job.body_hash&&!job.reviewed_at&&<button className="studio-secondary" disabled={busy}
          onClick={()=>void action('cfa_factory_review_script',{p_episode:episode,p_job:job.job_id,p_hash:job.body_hash},'Exact script reviewed.')}>Approve script revision</button>}
        {job.task==='script'&&job.reviewed_at&&job.body&&<button className="studio-secondary"
          onClick={()=>{setScript(job.body??'');setEditing(true)}}>Use reviewed script in plan</button>}
        {job.task==='scenes'&&job.body&&<form className="grid gap-2" onSubmit={(event)=>void saveStoryboard(event,job.job_id)}>
          <label>Editable scene JSON<textarea className="studio-input w-full" name="scenes" rows={6} defaultValue={job.body} /></label>
          <p>Provide an array with durationMs, description, and optional narration, imagePrompt, videoPrompt, camera and motion.</p>
          <button className="studio-secondary" disabled={busy}>Save unapproved storyboard draft</button>
          <Link to={'/projects/'+project+'/storyboard'}>Review in Storyboard Editor</Link>
        </form>}
      </details>)}
    </details>
    {editing&&<form className="studio-panel grid gap-3" onSubmit={prepare}>
      <label>Visual input<select className="studio-input" value={assembly} onChange={(event)=>setAssembly(event.target.value)}>
        <option value="scenes">Individual scenes</option><option value="master">Uploaded visual master</option>
      </select></label>
      <p>Use a reviewed storyboard and verified WAV narration. Scene-based subtitle timings need a human check.</p>
      <nav className="flex flex-wrap gap-3" aria-label="Scene inputs">
        <Link to={'/projects/'+project+'/production'}>Reviewed scene generation</Link>
        <Link to={'/projects/'+project+'/creative/audio'}>Voiceover Studio</Link>
        <Link to={'/projects/'+project+'/research'}>Research and SEO</Link>
      </nav>
      <label>Script<textarea className="studio-input w-full" name="script" rows={5} required maxLength={12000} value={script}
        onChange={(event)=>setScript(event.target.value)} /></label>
      <label>Reviewed storyboard<select className="studio-input" name="storyboard" value={board} onChange={(event)=>setBoard(event.target.value)} required>
        <option value="">Select a storyboard</option>
        {materials?.boards.map((item)=><option key={item.id} value={item.id}>Revision {item.version_no}</option>)}</select></label>
      {assembly==='scenes'&&scenes.map((scene)=><fieldset className="grid gap-2" key={scene.scene_id}>
        <legend>Scene {scene.position+1} · {scene.duration_ms/1000}s</legend>
        <label>Verified scene visual<select className="studio-input" name={scene.scene_id} required>
          <option value="">Select image or video</option>
          {materials?.assets.filter((item)=>item.mime_type!=='audio/wav').map((item)=>
            <option key={item.id} value={item.id}>{item.media_assets.name} · v{item.version_no}</option>)}
          {materials?.jobs.filter((job)=>job.blueprint_version_id===board&&job.scene_id===scene.scene_id&&job.status==='completed'&&job.output_version_id)
            .map((job)=><option key={job.id} value={job.output_version_id+':'+job.id}>Generated scene · {job.id.slice(0,8)}</option>)}
        </select></label>
        <label>Video start offset in milliseconds<input className="studio-input" type="number" min={0} name={scene.scene_id+'-offset'} defaultValue={0}/></label>
        {materials?.jobs.filter((job)=>job.blueprint_version_id===board&&job.scene_id===scene.scene_id).map((job)=>
          <p key={job.id}>Generation request {job.id.slice(0,8)} · {job.status.replaceAll('_',' ')}</p>)}
      </fieldset>)}
      {assembly==='master'&&<label>Visual master<select className="studio-input" name="master" required><option value="">Select verified media</option>
        {materials?.assets.filter((item)=>item.mime_type==='video/mp4').map((item)=><option key={item.id} value={item.id}>{item.media_assets.name} · v{item.version_no}</option>)}</select></label>}
      <label>Narration<select className="studio-input" name="narration" required><option value="">Select verified WAV</option>
        {materials?.assets.filter((item)=>item.mime_type==='audio/wav').map((item)=><option key={item.id} value={item.id}>{item.media_assets.name} · v{item.version_no}</option>)}
        {assembly==='scenes'&&materials?.jobs.filter((job)=>job.job_type==='audio_narration'&&job.status==='completed'&&job.output_version_id)
          .map((job)=><option key={job.id} value={job.output_version_id+':'+job.id}>Generated narration · {job.id.slice(0,8)}</option>)}</select></label>
      {assembly==='scenes'&&<label>Saved SEO revision<select className="studio-input" name="seo">
        <option value="">Add later in a new plan</option>{materials?.seo.map((item)=><option key={item.id} value={item.id}>SEO revision {item.version_no}</option>)}
      </select></label>}
      <label>Render profile<select className="studio-input" name="profile"><option value="portrait-720">Portrait 720</option>
        <option value="landscape-720">Landscape 720</option><option value="square-720">Square 720</option></select></label>
      <button className="studio-primary justify-self-start" disabled={busy||!materials||(assembly==='scenes'&&!scenes.length)}>Save plan for review</button>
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
          {run.plan.mode==='scenes'&&<p>{run.final_approval_id&&run.artifacts?.raw_master&&run.artifacts?.thumbnail?.approved&&run.seo?.content.description&&run.sources?.length
            ? 'Production package complete' : 'Production package incomplete · check thumbnail approval, SEO description, source references and final approval'}</p>}
          <p className="break-all">Verified MP4 SHA-256 {run.checksum} · {run.size_bytes} bytes</p>
          <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" onClick={()=>void download(run)}>Download verified MP4</button>
            <button className="studio-secondary" onClick={()=>saveFile('episode.srt',serializeSubtitles(run.plan.timeline,'srt'),'text/plain;charset=utf-8')}>Download subtitle cues</button>
            <button className="studio-secondary" onClick={()=>saveFile('episode.vtt',serializeSubtitles(run.plan.timeline,'vtt'),'text/vtt;charset=utf-8')}>Download WebVTT</button>
            {Object.entries(run.artifacts??{}).map(([kind,artifact])=><button key={kind} className="studio-secondary"
              onClick={()=>void downloadDerivative(artifact)}>{kind==='raw_master'?'Download raw master':'Download thumbnail'}</button>)}
            {typeof run.seo?.content.description==='string'&&<button className="studio-secondary"
              onClick={()=>saveFile('social-caption.txt',String(run.seo?.content.description),'text/plain;charset=utf-8')}>Download social caption</button>}
            <button className="studio-secondary" onClick={()=>saveFile('episode-manifest.json',JSON.stringify({
              export:run.export_id,version:run.version_id,checksum:run.checksum,bytes:run.size_bytes,planHash:run.plan_hash,
              timeline:run.timeline_id,research:run.plan.research,storyboard:run.plan.storyboard,finalApproval:run.final_approval_id,artifacts:run.artifacts,seo:run.seo,sources:run.sources,
            },null,2),'application/json')}>Download checksum manifest</button>
          </div>
          <Link to="/approvals">{run.final_approval_id?'View exact export approval':'Open Approval Center for final review'}</Link>
        </>}
        {run.stage==='reconciliation'&&<p>The renderer exhausted its attempts. Check the existing Render Queue before planning another run.</p>}
      </div>
    </details>)}
  </section>
}
