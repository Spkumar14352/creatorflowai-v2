import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Link, useNavigate } from 'react-router-dom'
import { MixedPreview } from './MixedPreview'
import { frameRates, renderProfiles, type FrameRate, type RenderProfile } from './renderProfiles'
import { importSubtitles, serializeSubtitles } from './subtitles'
import { initialDraft, overlap, overlays, splitClip, tracks, type Clip, type TimelineDraft, type Track } from './timeline'

type Scope = { client: SupabaseClient; brandId: string; projectId: string }
type Version = {
  id: string; version_no: number; language: string | null; raw_master_version_id: string | null; tracks: Clip[]
}
type Source = { id: string; asset_id: string; mime_type: string; version_no: number; metadata?:{verification?:string; derived?:{proxy?:unknown}}; media_assets: { name: string } }
type History = { undo: TimelineDraft[]; draft: TimelineDraft; redo: TimelineDraft[] }
const trackIds = Object.keys(tracks) as Track[]

function draftFrom(version?: Version): TimelineDraft {
  return version ? {
    language: version.language ?? 'en', master: version.raw_master_version_id ?? '', clips: version.tracks,
  } : initialDraft
}

async function loadTimeline({ client, brandId, projectId }: Scope, signal: AbortSignal) {
  const [versions, sources] = await Promise.all([
    client.from('timeline_versions').select('id,version_no,language,raw_master_version_id,tracks')
      .eq('brand_id', brandId).eq('project_id', projectId).order('version_no', { ascending: false })
      .limit(30).abortSignal(signal).overrideTypes<Version[], { merge: false }>(),
    client.from('asset_versions').select('id,asset_id,mime_type,version_no,metadata,media_assets!inner(name)')
      .eq('brand_id', brandId).is('media_assets.archived_at', null).not('verified_at', 'is', null)
      .order('created_at', { ascending: false }).order('id').limit(100).abortSignal(signal)
      .overrideTypes<Source[], { merge: false }>(),
  ])
  if (versions.error || sources.error) throw new Error('Could not load the timeline. Check the staging schema and retry.')
  if (versions.data.some((row) => !Array.isArray(row.tracks) || row.tracks.some((clip) => !clip || !Object.hasOwn(tracks, clip.track)))) {
    throw new Error('This project contains an unsupported timeline format.')
  }
  return { versions: versions.data, sources: sources.data }
}

function SourcePicker({ value, onChange, sources }: { value: string; onChange: (id: string) => void; sources: Source[] }) {
  return <select value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">Select media</option>
    {value && !sources.some((source) => source.id === value) && <option value={value}>Previously selected version</option>}
    {sources.map((source) => <option key={source.id} value={source.id}>{source.media_assets.name} · v{source.version_no}</option>)}
  </select>
}

export function Timeline({ projectName, ...scope }: Scope & { projectName: string }) {
  const { client, projectId, brandId } = scope
  const [data, setData] = useState<Awaited<ReturnType<typeof loadTimeline>> | null>(null)
  const [history, setHistory] = useState<History>({ draft: initialDraft, undo: [], redo: [] })
  const [profile, setProfile] = useState<RenderProfile>('landscape-720')
  const [enabledProfiles,setEnabledProfiles]=useState<RenderProfile[]>([])
  const [fps, setFps] = useState<FrameRate>(24)
  const [position, setPosition] = useState(0)
  const [masterDuration,setMasterDuration]=useState<{id:string;ms:number}|null>(null)
  const [track, setTrack] = useState<Track>('video')
  const [zoom, setZoom] = useState(1)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null)
  const { draft } = history
  const navigate = useNavigate()
  const duration = Math.max(1000,masterDuration?.id===draft.master?masterDuration.ms:0, ...draft.clips.map((clip) => clip.startMs + clip.durationMs))

  useEffect(()=>{
    const request=new AbortController()
    void client.rpc('cfa_enabled_render_profiles').abortSignal(request.signal).then(({data,error})=>{
      if(request.signal.aborted||error||!Array.isArray(data))return
      const profiles=data.filter((id):id is RenderProfile=>typeof id==='string'&&Object.hasOwn(renderProfiles,id))
      setEnabledProfiles(profiles)
      if(profiles.length)setProfile(profiles.includes('landscape-720')?'landscape-720':profiles[0])
    })
    return ()=>request.abort()
  },[client])

  useEffect(() => {
    const request = new AbortController()
    void loadTimeline({ client, brandId, projectId }, request.signal).then((result) => {
      if (request.signal.aborted) return
      setData(result)
      setHistory({ undo: [], draft: draftFrom(result.versions[0]), redo: [] })
    }, (failure: Error) => {
      if (!request.signal.aborted) setError(failure.message)
    })
    return () => request.abort()
  }, [client, brandId, projectId, revision])

  function change(edit: TimelineDraft) {
    setHistory(({ undo, draft }) => ({ undo: [...undo.slice(-39), draft], draft: edit, redo: [] }))
  }

  function step(direction: 'undo' | 'redo') {
    const forward = direction === 'undo' ? 'redo' : 'undo'
    const target = history[direction].at(-1)
    if (target) setHistory({
      ...history, draft: target, [direction]: history[direction].slice(0, -1), [forward]: [...history[forward], draft],
    })
  }

  function update(id: string, patch: Partial<Clip>) {
    change({ ...draft, clips: draft.clips.map((clip) => clip.id === id ? { ...clip, ...patch } : clip) })
  }

  function addClip() {
    const start = Math.max(0, ...draft.clips.filter((clip) => clip.track === track).map((clip) => clip.startMs + clip.durationMs))
    change({ ...draft, clips: [...draft.clips, {
      id: crypto.randomUUID(), track, startMs: start, sourceMs: 0, durationMs: 3000, volume: 100, transition: 'cut',
      assetVersionId: overlays(track) ? null : '', text: overlays(track) ? '' : null,
    }] })
  }

  async function save() {
    const invalid = draft.clips.some((clip) => (overlays(clip.track) ? !clip.text?.trim() : !clip.assetVersionId) ||
      [clip.startMs, clip.sourceMs, clip.durationMs, clip.volume].some((value) => !Number.isInteger(value) || value < 0) ||
      clip.durationMs < 100 || clip.volume > 100)
    if (invalid || overlap(draft.clips)) {
      setError('Add valid clip media or text and remove any overlap within the same track.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const { error } = await client.rpc('cfa_save_timeline', {
        p_brand_id: brandId, p_project_id: projectId, p_base_id: data?.versions[0]?.id ?? null,
        p_language: draft.language.trim(), p_master_id: draft.master || null, p_tracks: draft.clips,
      })
      if (error) throw error
      setData(null)
      setRevision((value) => value + 1)
    } catch (failure) {
      const code = (failure as { code?: string }).code
      setError(code === '40001' ? 'A newer timeline version exists. Keep this tab open to copy your changes before reloading.'
        : code === '42501' ? 'Your brand role does not allow saving timelines.'
          : 'Could not save the timeline. Check the language, clips, and staging migration.')
    } finally {
      setBusy(false)
    }
  }

  async function requestExport(version: Version, mode: 'raw' | 'legacy' | 'profile') {
    setError('')
    setBusy(true)
    try {
      const { error } = await client.rpc(mode==='raw' ? 'cfa_export_raw_master' :
        mode==='legacy' ? 'cfa_request_timeline_render' : 'cfa_request_profile_render', {
        p_brand: brandId, p_project: projectId, p_timeline: version.id,
        ...(mode==='profile'?{p_profile:profile,p_fps:fps}:{}),
      })
      if (error) throw error
      navigate(mode==='profile'?'/queue':'/exports')
    } catch (failure) {
      const code = (failure as { code?: string }).code
      setError(code === '42501' ? 'Your brand role does not allow this export.' : 'Could not request an export for this verified timeline version.')
    } finally {
      setBusy(false)
    }
  }

  async function previewMaster(source: Source) {
    setError('')
    setBusy(true)
    try {
      const { data, error } = await client.functions.invoke<{ url: string }>('media-download', {
        body: { brandId, assetId: source.asset_id, versionId: source.id, mode: 'preview' },
      })
      if (error || !data?.url) throw new Error()
      setPreview({ id: source.id, url: data.url })
    } catch {
      setError('Could not open the raw master. Check access and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function loadSubtitles(file:File) {
    setError('')
    try {
      if(file.size>128000)throw new Error()
      const imported=importSubtitles(await file.text(),()=>crypto.randomUUID())
      const other=draft.clips.filter((clip)=>clip.track!=='subtitles')
      if(!imported.length||imported.length+other.length>250)throw new Error()
      if(draft.clips.length!==other.length&&!window.confirm('Replace the current draft subtitle cues?'))return
      change({...draft,clips:[...other,...imported]})
    } catch {setError('Could not import cues. Use SRT or WebVTT with non-overlapping timestamps and plain text.')}
  }

  function downloadSubtitles(version: Version,format:'srt'|'vtt') {
    try {
      const text=serializeSubtitles(version.tracks,format)
      const url=URL.createObjectURL(new Blob([text],{type:format==='srt'?'application/x-subrip':'text/vtt'}))
      const link=document.createElement('a')
      link.href=url;link.download='subtitles-v'+version.version_no+'.'+format;link.click()
      window.setTimeout(()=>URL.revokeObjectURL(url),1000)
    } catch {setError('The saved subtitle cues could not be exported.')}
  }

  const master = data?.sources.find((source) => source.id === draft.master)
  return <div className="grid gap-5">
    <header>
      <Link className="studio-link text-sm" to={`/projects/${projectId}`}>Back to project</Link>
      <h1 className="mt-2">Timeline Editor</h1>
      <p className="mt-2 break-words text-sm text-muted">{projectName}</p>
    </header>
    {error && <p role="alert" className="studio-panel">{error}</p>}
    {!data && (error ? <button className="studio-secondary w-fit" onClick={() => {
      setError('')
      setRevision((current) => current + 1)
    }}>Retry</button> : <p className="studio-panel" role="status">Loading timeline…</p>)}
    {data && <>
      <section className="studio-panel grid gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <label>Language code<input value={draft.language} maxLength={30} placeholder="te, hi, en"
            disabled={busy} onChange={(event) => change({ ...draft, language: event.target.value })} /></label>
          <label className="min-w-0">Raw visual master
            <SourcePicker value={draft.master} sources={data.sources.filter((source) => source.mime_type === 'video/mp4')}
              onChange={(id) => change({ ...draft, master: id })} />
          </label>
          {master && <button className="studio-secondary" disabled={busy} onClick={() => void previewMaster(master)}>Preview raw master</button>}
        </div>
        {preview?.id === draft.master && <video className="w-full max-w-3xl rounded-card bg-black" controls src={preview.url} />}
      </section>
      <section className="studio-panel grid gap-4">
        <MixedPreview client={client} brand={brandId} draft={draft} sources={data.sources}
          position={position} setPosition={setPosition} duration={duration} onMasterDuration={setMasterDuration} />
        <div className="flex flex-wrap items-end gap-3">
          <label>Track<select value={track} disabled={busy} onChange={(event) => setTrack(event.target.value as Track)}>
            {trackIds.map((kind) => <option key={kind} value={kind}>{tracks[kind]}</option>)}
          </select></label>
          <button className="studio-secondary" disabled={busy || draft.clips.length >= 250} onClick={addClip}>Add clip</button>
          <button className="studio-secondary" disabled={busy || !history.undo.length} onClick={() => step('undo')}>Undo</button>
          <button className="studio-secondary" disabled={busy || !history.redo.length} onClick={() => step('redo')}>Redo</button>
          <button className="studio-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Working…' : 'Save timeline version'}</button>
        </div>
        <label className="max-w-60">Import subtitles
          <input type="file" accept=".srt,.vtt" disabled={busy} onChange={(event)=>{
            const file=event.currentTarget.files?.[0]
            if(file)void loadSubtitles(file)
            event.currentTarget.value=''
          }} />
        </label>
        <label className="max-w-60">Timeline zoom<input type="range" min={1} max={4} value={zoom}
          onChange={(event) => setZoom(Number(event.target.value))} /></label>
        <div className="min-w-0 overflow-x-auto" aria-label="Timeline track overview">
          <div className="grid min-w-60 gap-2" style={{ width: `${zoom * 100}%` }}>
            {trackIds.map((kind) => <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2" key={kind}>
              <span className="text-xs text-muted">{tracks[kind]}</span>
              <div className="relative h-5 rounded-control bg-raised">
                {draft.clips.filter((clip) => clip.track === kind).map((clip) => <span key={clip.id}
                  aria-hidden="true" className="absolute inset-y-0 rounded-control bg-brand"
                  style={{ left: `${clip.startMs / duration * 100}%`, width: `${clip.durationMs / duration * 100}%` }} />)}
              </div>
            </div>)}
          </div>
        </div>
      </section>
      {draft.clips.length === 0 && <p className="studio-panel text-muted">Add a clip to start editing.</p>}
      {draft.clips.map((clip, index) => <fieldset className="studio-panel grid gap-3" disabled={busy} key={clip.id}>
        <legend className="px-2 font-semibold">{tracks[clip.track]} clip {index + 1}</legend>
        {overlays(clip.track)
          ? <label>Overlay text<textarea value={clip.text ?? ''} maxLength={1000} onChange={(event) => update(clip.id, { text: event.target.value })} /></label>
          : <label>Media version<SourcePicker value={clip.assetVersionId ?? ''} sources={data.sources.filter((source) =>
            clip.track === 'video' ? /^(video|image)\//.test(source.mime_type) : source.mime_type.startsWith('audio/'))}
            onChange={(assetVersionId) => update(clip.id, { assetVersionId })} /></label>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {([['startMs', 'Position (ms)'], ['sourceMs', 'Source in (ms)'], ['durationMs', 'Duration (ms)'], ['volume', 'Volume (%)']] as const)
            .map(([key, label]) => <label key={key}>{label}<input type="number" min={key === 'durationMs' ? 100 : 0}
              max={key === 'volume' ? 100 : 99999999} value={clip[key]} onChange={(event) => update(clip.id, { [key]: Number(event.target.value) })} /></label>)}
          <label>Transition<select value={clip.transition} onChange={(event) => update(clip.id, { transition: event.target.value as Clip['transition'] })}>
            <option value="cut">Cut</option><option value="fade">Fade</option>
          </select></label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="studio-secondary" disabled={position-clip.startMs<100||clip.startMs+clip.durationMs-position<100} onClick={() => {
            const pieces = splitClip(clip, position-clip.startMs, crypto.randomUUID())
            if (pieces) change({ ...draft, clips: draft.clips.flatMap((item) => item.id === clip.id ? pieces : item) })
          }}>Split at playhead</button>
          <button className="studio-secondary" disabled={draft.clips.length>=250} onClick={()=>{
            const end=Math.max(...draft.clips.filter((item)=>item.track===clip.track).map((item)=>item.startMs+item.durationMs))
            change({...draft,clips:[...draft.clips,{...clip,id:crypto.randomUUID(),startMs:end}]})
          }}>Duplicate to track end</button>
          <button className="studio-secondary" onClick={() => change({ ...draft, clips: draft.clips.filter((item) => item.id !== clip.id) })}>Remove clip</button>
        </div>
      </fieldset>)}
      {!!data.versions.length && <section className="studio-panel grid gap-3">
        <h2>Recent versions</h2>
        {enabledProfiles.length>0&&<div className="flex flex-wrap gap-3">
          <label>Output format<select value={profile} onChange={(event)=>{
            const value=event.target.value as RenderProfile
            setProfile(value)
            if(value==='landscape-1080-5m')setFps(24)
          }}>
            {enabledProfiles.map((id)=><option key={id} value={id}>{renderProfiles[id].label}</option>)}
          </select></label>
          <label>Frames per second<select value={fps} disabled={profile==='landscape-1080-5m'} onChange={(event)=>setFps(Number(event.target.value) as FrameRate)}>
            {frameRates.map((rate)=><option key={rate}>{rate}</option>)}
          </select></label>
        </div>}
        <p className="text-sm text-muted">{profile==='landscape-1080-5m'
            ?'Extended profile: up to five minutes, 24 clips, 64 MiB per source, 256 MiB total sources and 32 MiB output. Worker and storage configuration required.'
            :'Standard profiles: up to 90 seconds, 24 clips and 8 MiB per source and output.'}
          {!enabledProfiles.length&&' No new profiles are enabled on this deployment.'}</p>
        {data.versions.map((version) => <div className="flex flex-wrap gap-2" key={version.id}><button className="studio-secondary w-fit" disabled={busy} onClick={() => {
          if (history.undo.length && !window.confirm('Replace the current timeline draft with this version?')) return
          change(draftFrom(version))
        }}>Load version {version.version_no} · {version.language ?? 'Unspecified language'}</button>
          {version.raw_master_version_id && <button className="studio-secondary w-fit" disabled={busy}
            onClick={() => void requestExport(version, 'raw')}>Export raw MP4 · v{version.version_no}</button>}
          {version.raw_master_version_id && <button className="studio-secondary w-fit" disabled={busy}
            onClick={() => void requestExport(version, 'legacy')}>Queue legacy mixed MP4 · v{version.version_no}</button>}
          {version.raw_master_version_id&&enabledProfiles.length>0&&<button className="studio-secondary" disabled={busy}
            onClick={()=>void requestExport(version,'profile')}>Queue profile render</button>}
          {version.tracks.some((clip)=>clip.track==='subtitles')&&(['srt','vtt'] as const).map((format)=><button
            className="studio-secondary" key={format} onClick={()=>downloadSubtitles(version,format)}>Download {format.toUpperCase()}</button>)}
        </div>)}
      </section>}
    </>}
  </div>
}
