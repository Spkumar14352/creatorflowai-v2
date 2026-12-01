import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

type Scope = { client: SupabaseClient; brandId: string; projectId: string }
type Scene = { scene_id: string; position: number; chapter: string | null; duration_ms: number; direction: { description?: string; videoPrompt?: string; narration?: string } }
type Blueprint = { id: string; version_no: number; reviewed_at: string; blueprint_scenes: Scene[] }
type Offer = { price_id: string; provider: string; model_key: string; credits: number }

async function loadProduction({ client, brandId, projectId }: Scope, retryId: string | null, signal: AbortSignal) {
  const [blueprints, offers, previous] = await Promise.all([
    client.from('blueprint_versions').select('id,version_no,reviewed_at,blueprint_scenes(scene_id,position,chapter,duration_ms,direction)')
      .eq('brand_id', brandId).eq('project_id', projectId).not('reviewed_at', 'is', null)
      .order('version_no', { ascending: false }).limit(50).abortSignal(signal)
      .overrideTypes<Blueprint[], { merge: false }>(),
    client.rpc('cfa_scene_offers', { p_brand: brandId }).abortSignal(signal),
    retryId ? client.from('generation_jobs').select('blueprint_version_id,scene_id')
      .eq('brand_id', brandId).eq('project_id', projectId).eq('status', 'failed').eq('id', retryId)
      .abortSignal(signal).maybeSingle() : null,
  ])
  if (blueprints.error) throw new Error('Could not load reviewed storyboards.')
  if (retryId && !previous?.data) throw new Error('This failed scene is unavailable.')
  const offered = Array.isArray(offers.data) ? offers.data as Offer[] : []
  return { blueprints: blueprints.data, offers: offered, offersUnavailable: Boolean(offers.error), retry: previous?.data }
}

export function SceneProduction({ projectName, documentary, ...scope }: Scope & { projectName: string; documentary: boolean }) {
  const { client, brandId, projectId } = scope
  const [data, setData] = useState<Awaited<ReturnType<typeof loadProduction>> | null>(null)
  const [blueprintId, setBlueprintId] = useState('')
  const [sceneId, setSceneId] = useState('')
  const [offerId, setOfferId] = useState('')
  const [revision, setRevision] = useState(0)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<{ signature: string; id: string } | null>(null)
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const retryId = params.get('retry')
  const blueprint = data?.blueprints.find((item) => item.id === blueprintId)
  const scene = blueprint?.blueprint_scenes.find((item) => item.scene_id === sceneId)
  const offer = data?.offers.find((item) => item.price_id === offerId)

  useEffect(() => {
    const controller = new AbortController()
    void loadProduction({ client, brandId, projectId }, retryId, controller.signal).then((value) => {
      if (controller.signal.aborted) return
      setData(value)
      if (value.retry) {
        setBlueprintId(value.retry.blueprint_version_id)
        setSceneId(value.retry.scene_id)
      }
      setApproved(false)
    }, (failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message)
    })
    return () => controller.abort()
  }, [client, brandId, projectId, retryId, revision])

  async function submit() {
    if (!blueprint || !scene || !offer || !approved || busy) return
    const signature = JSON.stringify([blueprint.id, scene.scene_id, offer.price_id, offer.credits, retryId])
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
    setBusy(true)
    setError('')
    try {
      const { error } = await client.rpc('cfa_submit_scene', {
        p_brand: brandId, p_project: projectId, p_blueprint: blueprint.id, p_scene: scene.scene_id,
        p_price: offer.price_id, p_expected_credits: offer.credits, p_request: request.current.id, p_retry_of: retryId,
      })
      if (error) throw error
      navigate('/queue')
    } catch (failure) {
      const code = (failure as { code?: string }).code
      setError(code === '42501' ? 'This job requires brand management and workspace billing authority.'
        : code === 'P0001' ? 'The workspace does not have enough available credits.'
          : code === '22023' ? 'The offer, scene, or retry status changed. Refresh before submitting again.'
            : 'Could not confirm the submission. Retry the same selection to avoid creating another job.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="grid gap-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><Link className="studio-link text-sm" to={`/projects/${projectId}`}>Back to project</Link>
        <h1 className="mt-2">{documentary ? 'Documentary Studio' : 'AI Video Studio'}</h1>
        <p className="mt-2 break-words text-sm text-muted">{projectName}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className="studio-secondary" to={`/projects/${projectId}/research`}>Project research</Link>
        <Link className="studio-secondary" to={`/assistant?project=${encodeURIComponent(projectId)}`}>Prepare a script</Link>
        <Link className="studio-secondary" to={`/projects/${projectId}/storyboard`}>Open storyboard</Link>
        <Link className="studio-secondary" to={`/approvals?project=${encodeURIComponent(projectId)}`}>Approval Center</Link>
      </div>
    </header>
    {error && <p className="studio-panel" role="alert">{error}</p>}
    {!data && !error && <p className="studio-panel" role="status">Loading production options…</p>}
    <button className="studio-secondary w-fit" disabled={busy} onClick={() => {
      setData(null)
      setError('')
      setApproved(false)
      setRevision((value) => value + 1)
    }}>Refresh options</button>
    {data && <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="studio-panel grid content-start gap-3">
        <h2>{documentary ? 'Reviewed chapters and scenes' : 'Reviewed storyboard'}</h2>
        {data.blueprints.length ? <>
          <label>Blueprint version<select value={blueprintId} disabled={busy || Boolean(retryId)} onChange={(event) => {
            setBlueprintId(event.target.value)
            setSceneId('')
            setApproved(false)
          }}>
            <option value="">Select a reviewed version</option>
            {data.blueprints.map((version) => <option key={version.id} value={version.id}>Version {version.version_no}</option>)}
          </select></label>
          {blueprint && <label>Scene<select aria-label="Scene" value={sceneId} disabled={busy || Boolean(retryId)} onChange={(event) => {
            setSceneId(event.target.value)
            setApproved(false)
          }}>
            <option value="">Select a scene</option>
            {[...blueprint.blueprint_scenes].sort((a, b) => a.position - b.position).map((item) => (
              <option key={item.scene_id} value={item.scene_id}>
                {item.chapter ? item.chapter + ' · ' : ''}Scene {item.position + 1}
              </option>
            ))}
          </select></label>}
          {scene && <div className="grid gap-2 break-words rounded-card bg-raised p-4 text-sm">
            <p>{scene.direction.description}</p>
            {scene.direction.videoPrompt && <p>{scene.direction.videoPrompt}</p>}
            {documentary && scene.direction.narration && <p>{scene.direction.narration}</p>}
            <p className="text-muted">{scene.duration_ms / 1000} seconds</p>
          </div>}
        </> : <p className="text-sm text-muted">Save and review a storyboard version to choose scenes for production.</p>}
      </section>
      <section className="studio-panel grid content-start gap-3">
        <h2>Generation approval</h2>
        {data.offersUnavailable ? <p role="status" className="text-sm text-muted">Generation setup is unavailable for this environment.</p>
          : !data.offers.length ? <p role="status" className="text-sm text-muted">No verified generation offers are available for this brand.</p>
          : <label>Verified provider and price<select value={offerId} disabled={busy} onChange={(event) => {
            setOfferId(event.target.value)
            setApproved(false)
          }}>
            <option value="">Select an offer</option>
            {data.offers.map((item) => <option key={item.price_id} value={item.price_id}>
              {item.provider} · {item.model_key} · {item.credits} credits
            </option>)}
          </select></label>}
        {offer && scene && <label className="studio-option">
          <input type="checkbox" checked={approved} disabled={busy} onChange={(event) => setApproved(event.target.checked)} />
          Approve reserving {offer.credits} credits for this scene.
        </label>}
        <button className="studio-primary" disabled={!offer || !scene || !approved || busy} onClick={() => void submit()}>
          {busy ? 'Submitting…' : 'Approve and queue scene'}
        </button>
      </section>
    </div>}
  </div>
}
