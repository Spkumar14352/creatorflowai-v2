import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Link, useSearchParams } from 'react-router-dom'

type Scene = {
  key: string; chapter: string; description: string; durationMs: number
  imagePrompt: string; videoPrompt: string; characters: string
  narration: string; camera: string; lighting: string; motion: string
}
type Version = { id: string; version_no: number; blueprint: { scenes: Scene[] }; reviewed_at: string | null }
type Scope = { client: SupabaseClient; brandId: string; projectId: string }
const fields = {
  chapter: 'Chapter', description: 'Scene description', imagePrompt: 'Image prompt', videoPrompt: 'Video prompt',
  characters: 'Character references', narration: 'Narration', camera: 'Camera angle', lighting: 'Lighting', motion: 'Motion',
} as const

const emptyScene = (): Scene => ({
  key: crypto.randomUUID(), chapter: '', description: '', durationMs: 5000, imagePrompt: '',
  videoPrompt: '', characters: '', narration: '', camera: '', lighting: '', motion: '',
})

async function readVersions({ client, brandId, projectId }: Scope, page: number, signal: AbortSignal, pinned: string) {
  const { data, error } = await client.from('blueprint_versions').select('id,version_no,blueprint,reviewed_at')
    .eq('brand_id', brandId).eq('project_id', projectId).order('version_no', { ascending: false })
    .range(0, page * 20).abortSignal(signal).overrideTypes<Version[], { merge: false }>()
  if (error) throw new Error('Could not load storyboard versions. Check the staging schema and retry.')
  if (pinned && !data.some((row) => row.id === pinned)) {
    const selected = await client.from('blueprint_versions').select('id,version_no,blueprint,reviewed_at')
      .eq('brand_id', brandId).eq('project_id', projectId).eq('id', pinned).abortSignal(signal)
      .maybeSingle().overrideTypes<Version, { merge: false }>()
    if (selected.error || !selected.data) throw new Error('The exact storyboard version is unavailable.')
    data.push(selected.data)
  }
  if (data.some((row) => !Array.isArray(row.blueprint?.scenes))) throw new Error('This storyboard uses an unsupported format.')
  return data
}

export function Storyboard({ projectName, ...scope }: Scope & { projectName: string }) {
  const { client, brandId, projectId } = scope
  const [params] = useSearchParams()
  const pinned = params.get('version') ?? ''
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [scenes, setScenes] = useState<Scene[]>([])
  const [revision, setRevision] = useState(0)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latest = versions?.[0]
  const current = versions?.find((candidate) => candidate.id === selected)
  const historical = current && current.id !== latest?.id
  const canReview = !!latest && !latest.reviewed_at && JSON.stringify(latest.blueprint.scenes) === JSON.stringify(scenes)

  useEffect(() => {
    const controller = new AbortController()
    void readVersions({ client, brandId, projectId }, page, controller.signal, revision === 0 ? pinned : '').then((data) => {
      if (controller.signal.aborted) return
      setVersions(data)
      if (page === 1) {
        const version = (revision === 0 && pinned ? data.find((row) => row.id === pinned) : data[0])
        setSelected(version?.id ?? '')
        setScenes(version?.blueprint.scenes ?? [])
      }
    }, (failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message)
    })
    return () => controller.abort()
  }, [client, brandId, projectId, page, revision, pinned])

  function refresh() {
    setPage(1)
    setVersions(null)
    setError('')
    setRevision((value) => value + 1)
  }

  async function save(review: boolean) {
    if (!scenes.length || scenes.some((scene) => !scene.description.trim() ||
      !Number.isInteger(scene.durationMs) || scene.durationMs < 500 || scene.durationMs > 600000)) {
      setError('Each scene needs a description and a duration of 0.5 to 600 seconds.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const { error } = await client.rpc('cfa_save_blueprint', {
        p_brand_id: brandId, p_project_id: projectId, p_base_id: latest?.id ?? null, p_scenes: scenes, p_review: review,
      })
      if (error) throw error
      refresh()
    } catch (failure) {
      const code = (failure as { code?: string }).code
      setError(code === '40001' ? 'A newer storyboard exists. Copy your draft before reloading the latest version.'
        : code === '42501' ? 'Your brand role does not allow this action.'
          : 'Could not save this storyboard. Confirm the migration and try again.')
    } finally {
      setBusy(false)
    }
  }

  function move(index: number, change: number) {
    const updated = [...scenes]
    const target = index + change
    updated[index] = scenes[target]
    updated[target] = scenes[index]
    setScenes(updated)
  }

  return <div className="grid gap-5">
    <header>
      <Link className="studio-link text-sm" to={`/projects/${projectId}`}>Back to project</Link>
      <h1 className="mt-2">Storyboard & Blueprint Editor</h1>
      <p className="mt-2 break-words text-sm text-muted">{projectName}</p>
    </header>
    {!versions && (error ? <section className="studio-panel"><p role="alert">{error}</p>
      <button className="studio-secondary mt-3" onClick={refresh}>Retry</button></section> :
      <p className="studio-panel" role="status">Loading storyboard…</p>)}
    {versions && <>
      <section className="studio-panel flex flex-wrap items-end gap-3" aria-label="Storyboard version history">
        {versions.length > 0 && <label>Version<select value={selected} disabled={busy} onChange={(event) => {
          const version = versions.find((item) => item.id === event.target.value)
          if (!version || (current && JSON.stringify(current.blueprint.scenes) !== JSON.stringify(scenes)
            && !window.confirm('Switch versions and discard unsaved changes?'))) return
          setSelected(version.id)
          setScenes(version.blueprint.scenes)
          setError('')
        }}>{versions.filter((item, index) => index < page * 20 || item.id === selected).map((version) => <option key={version.id} value={version.id}>
          Version {version.version_no} · {version.reviewed_at ? 'Reviewed' : 'Draft'}
        </option>)}</select></label>}
        {versions.length > page * 20 && <button className="studio-secondary" disabled={busy} onClick={() => setPage(page + 1)}>Load older versions</button>}
        {!historical && <>
          <button className="studio-secondary" disabled={busy || scenes.length >= 60} onClick={() => setScenes([...scenes, emptyScene()])}>Add scene</button>
          <button className="studio-primary" disabled={busy || scenes.length === 0} onClick={() => void save(false)}>Save draft</button>
          <button className="studio-secondary" disabled={busy || !canReview} onClick={() => void save(true)}>Mark saved version reviewed</button>
        </>}
        {historical && <p className="text-sm text-muted">Earlier versions are read-only.</p>}
        {error && <p role="alert" className="basis-full">{error}</p>}
      </section>
      {scenes.length === 0 && <p className="studio-panel text-muted">Add a scene to start your storyboard.</p>}
      {scenes.map((scene, index) => <section className="studio-panel grid gap-4" key={scene.key}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2>Scene {index + 1}</h2>
          {!historical && <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" disabled={busy || index === 0} onClick={() => move(index, -1)}>Move up</button>
            <button className="studio-secondary" disabled={busy || index + 1 === scenes.length} onClick={() => move(index, 1)}>Move down</button>
            <button className="studio-secondary" disabled={busy} onClick={() => setScenes(scenes.filter((item) => item.key !== scene.key))}>Remove</button>
          </div>}
        </div>
        <fieldset disabled={busy || Boolean(historical)} className="grid gap-4 sm:grid-cols-2">
          <label>Duration (seconds)<input type="number" min={0.5} max={600} step={0.5} value={scene.durationMs / 1000}
            onChange={(event) => setScenes(scenes.map((item) => item.key === scene.key ? { ...item, durationMs: Math.round(Number(event.target.value) * 1000) } : item))} /></label>
          {Object.entries(fields).map(([key, label]) => <label key={key}>{label}<textarea
            maxLength={2000} rows={2} value={scene[key as keyof typeof fields]} onChange={(event) => {
              setScenes(scenes.map((item) => item.key === scene.key ? { ...item, [key]: event.target.value } : item))
            }} /></label>)}
        </fieldset>
      </section>)}
    </>}
  </div>
}
