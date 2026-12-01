import { useEffect, useState, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Link, useSearchParams } from 'react-router-dom'
import { CreativeOffers } from './CreativeOffers'
import { MediaUpload } from '../production/MediaUpload'
import { blankDraft, describeError, getBrandVersions, getDrafts, getPrivateMedia, getSources, newSlide, studioTitles,
  type BrandVersion, type DesignStyle, type Draft, type DraftVersion, type Slide, type Source, type StudioKind } from './data'
import { canvasBlob, dimensions, drawSlide } from './render'
import { MediaPicker, PrivatePreview } from './shared'

type Template = { id: string; name: string; configuration: { brandVersionId?: string } }
type DictionaryEntry = { id: string; term: string; pronunciation: string; language: string }
type ExportFormat = 'png' | 'jpeg' | 'pdf' | 'zip'

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function CreativeStudio({ client, brandId, projectId, projectName, kind }: {
  client: SupabaseClient; brandId: string; projectId: string; projectName: string; kind: StudioKind
}) {
  const [params] = useSearchParams()
  const pinned = params.get('version') ?? ''
  const [draft, setDraft] = useState(() => blankDraft(projectName))
  const [versions, setVersions] = useState<DraftVersion[] | null>(null)
  const [brands, setBrands] = useState<BrandVersion[]>([])
  const [brandVersion, setBrandVersion] = useState('')
  const [versionId, setVersionId] = useState('')
  const [sources, setSources] = useState<Source[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [dictionary, setDictionary] = useState<DictionaryEntry[]>([])
  const [revision, setRevision] = useState(0)
  const [mediaRevision, setMediaRevision] = useState(0)
  const [selectedSlide, setSelectedSlide] = useState(0)
  const [duration, setDuration] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const isDesign = kind === 'thumbnail' || kind === 'carousel'
  const latest = versions?.[0]
  const saved = versions?.find((item) => item.id === versionId)
  const brand = brands.find((item) => item.id === brandVersion)
  const activeSlide = draft.slides[selectedSlide] ?? draft.slides[0]
  const controls = kind === 'thumbnail' && activeSlide ? { ...draft, ...activeSlide } : draft
  const ref = sources.find((source) => source.id === draft.referenceId)
  const images = sources.filter((source) => source.mime_type.startsWith('image/'))
  const scope = kind === 'audio' ? sources.filter((source) => source.mime_type.startsWith('audio/')) : images
  const pristine = saved && JSON.stringify({ ...blankDraft(projectName), ...saved.configuration }) === JSON.stringify(draft)
    && (saved.brand_version_id ?? '') === brandVersion

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([getDrafts(client, brandId, projectId, kind, controller.signal, revision === 0 ? pinned : ''),
      getBrandVersions(client, brandId, controller.signal)]).then(([drafts, kits]) => {
      if (controller.signal.aborted) return
      setVersions(drafts)
      setBrands(kits)
      const exact = revision === 0 && pinned ? drafts.find((item) => item.id === pinned) : drafts[0]
      setVersionId(exact?.id ?? '')
      const identity = kits[0]?.identity
      setDraft({ ...blankDraft(projectName),
        ...(!drafts.length && identity && (kind === 'thumbnail' || kind === 'carousel')
          ? { background: identity.background, foreground: identity.accent } : {}),
        ...(exact?.configuration ?? {}),
      })
      setBrandVersion(exact ? exact.brand_version_id ?? '' : kits[0]?.id ?? '')
      setSelectedSlide(0)
    }, (failure) => { if (!controller.signal.aborted) setError(describeError(failure)) })
    return () => controller.abort()
  }, [client, brandId, projectId, kind, projectName, revision, pinned])

  useEffect(() => {
    const controller = new AbortController()
    void getSources(client, brandId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setSources(result)
    }, (failure) => { if (!controller.signal.aborted) setError(describeError(failure)) })
    return () => controller.abort()
  }, [client, brandId, mediaRevision])

  useEffect(() => {
    if (kind !== 'thumbnail' && kind !== 'carousel') return
    const controller = new AbortController()
    void client.from('brand_templates').select('id,name,configuration').eq('brand_id', brandId)
      .eq('template_type', kind).order('name').limit(100).abortSignal(controller.signal)
      .overrideTypes<Template[], { merge: false }>().then(({ data, error }) => {
        if (controller.signal.aborted) return
        if (error) setError('Could not load studio templates.')
        else setTemplates(data)
      })
    return () => controller.abort()
  }, [brandId, client, kind])

  useEffect(() => {
    if (kind !== 'audio') return
    const controller = new AbortController()
    void client.from('pronunciation_entries').select('id,term,pronunciation,language').eq('brand_id', brandId)
      .order('term').limit(100).abortSignal(controller.signal).overrideTypes<DictionaryEntry[], { merge: false }>()
      .then(({ data, error }) => {
        if (controller.signal.aborted) return
        if (error) setError('Could not load the brand pronunciation dictionary.')
        else setDictionary(data)
      })
    return () => controller.abort()
  }, [brandId, client, kind, revision])

  function change(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch })
  }

  function changeSlide(patch: Partial<Slide>) {
    if (activeSlide) change({ slides: draft.slides.map((row) => row.id === activeSlide.id ? { ...row, ...patch } : row) })
  }

  function changeControls(patch: Partial<DesignStyle>) {
    if (kind === 'thumbnail' && activeSlide) changeSlide(patch)
    else change(patch)
  }

  function reorderSlide(source: number, target: number) {
    if (source < 0 || source >= draft.slides.length || target < 0 || target >= draft.slides.length) return
    const next = [...draft.slides]
    const [current] = next.splice(source, 1)
    next.splice(target, 0, current)
    change({ slides: next })
    setSelectedSlide(target)
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setMessage('')
    try { await action() }
    catch (failure) { setError(describeError(failure)) }
    finally { setBusy(false) }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run(async () => {
      const { error } = await client.rpc('cfa_save_creative_draft', {
        p_brand: brandId, p_project: projectId, p_studio: kind, p_base: latest?.id ?? null,
        p_configuration: draft, p_brand_version: brandVersion || null,
      })
      if (error) throw error
      setRevision((value) => value + 1)
      setMessage('Saved as a version.')
    })
  }

  function exportDesign(format: ExportFormat) {
    if (!isDesign || !saved || !pristine) return
    void run(async () => {
      const isBatch = format === 'pdf' || format === 'zip'
      const items = isBatch ? draft.slides : activeSlide ? [activeSlide] : []
      if (!items.length) throw new Error('Add a slide before exporting.')
      const artifacts = []
      for (const item of items) {
        let bitmap: ImageBitmap | null = null
        try {
          if (item.imageId) {
            const image = images.find((candidate) => candidate.id === item.imageId)
            if (!image) throw new Error('A saved slide image is unavailable.')
            bitmap = await createImageBitmap(await getPrivateMedia(client, brandId, image, AbortSignal.timeout(20_000)))
          }
          const heading = brand?.identity.heading
          const font = heading === 'Inter' ? '"Inter Variable", sans-serif' : '"Manrope Variable", "Noto Sans Telugu", "Noto Sans Devanagari", sans-serif'
          const canvas = await drawSlide(kind, draft, item, bitmap, draft.slides.indexOf(item), font)
          artifacts.push(await canvasBlob(canvas, format === 'jpeg' ? 'image/jpeg' : 'image/png'))
        } finally { bitmap?.close() }
      }
      const filename = (draft.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || kind) + '-v' + saved.version_no
      if (format === 'pdf') {
        const { PDFDocument } = await import('pdf-lib')
        const document = await PDFDocument.create()
        const { width, height } = dimensions(kind, draft.preset)
        for (const file of artifacts) {
          const image = await document.embedPng(await file.arrayBuffer())
          document.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height })
        }
        download(new Blob([new Uint8Array(await document.save())], { type: 'application/pdf' }), filename + '.pdf')
      } else if (format === 'zip') {
        const { default: JSZip } = await import('jszip')
        const archive = new JSZip()
        for (const [index, artifact] of artifacts.entries()) archive.file(`slide-${index + 1}.png`, await artifact.arrayBuffer())
        download(await archive.generateAsync({ type: 'blob' }), filename + '.zip')
      } else download(artifacts[0], filename + (format === 'jpeg' ? '.jpg' : '.png'))
      setMessage('Export created from the saved draft.')
    })
  }

  function addNarrationToTimeline() {
    if (!pristine || !saved || !duration) return
    void run(async () => {
      const { error } = await client.rpc('cfa_audio_to_timeline', {
        p_brand: brandId, p_project: projectId, p_draft: saved.id, p_duration: duration,
      })
      if (error) throw error
      setMessage('Audio saved to a new language timeline version.')
    })
  }

  function importNarration() {
    void run(async () => {
      const { data, error } = await client.from('blueprint_versions')
        .select('version_no,blueprint_scenes(position,direction)')
        .eq('brand_id', brandId).eq('project_id', projectId).not('reviewed_at', 'is', null)
        .order('version_no', { ascending: false }).limit(1).maybeSingle()
      if (error) throw error
      const scenes = (data?.blueprint_scenes ?? []) as { position: number; direction: { narration?: string } }[]
      const narration = scenes.sort((a, b) => a.position - b.position).map((scene) => scene.direction.narration?.trim())
        .filter(Boolean).join('\n\n')
      if (!narration) throw new Error('The latest reviewed storyboard has no narration.')
      if (narration.length > 5000) throw new Error('The reviewed narration exceeds this editor’s 5,000 character limit.')
      change({ narration })
      setMessage(`Narration copied from reviewed storyboard version ${data?.version_no}.`)
    })
  }

  function savePronunciation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    void run(async () => {
      const { error } = await client.rpc('cfa_save_pronunciation', {
        p_brand: brandId, p_language: draft.language, p_term: values.get('term'), p_pronunciation: values.get('pronunciation'),
      })
      if (error) throw error
      form.reset()
      const { data, error: readError } = await client.from('pronunciation_entries').select('id,term,pronunciation,language')
        .eq('brand_id', brandId).order('term').limit(100).overrideTypes<DictionaryEntry[], { merge: false }>()
      if (readError) throw readError
      setDictionary(data)
    })
  }

  return <div className="grid gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><Link className="studio-link text-sm" to={`/projects/${projectId}`}>Back to project</Link>
        <h1 className="mt-2">{studioTitles[kind]}</h1><p className="mt-2 text-sm text-muted">{projectName}</p></div>
      <div className="flex flex-wrap gap-2">
        {(kind === 'thumbnail' || kind === 'carousel') && <Link className="studio-secondary"
          to={`/projects/${projectId}/research`}>Project research</Link>}
        <Link className="studio-secondary" to="/media">Media Library</Link>
        <Link className="studio-secondary" to={`/approvals?project=${encodeURIComponent(projectId)}`}>Approval Center</Link>
      </div>
    </header>
    {error && <p className="studio-panel" role="alert">{error}</p>}
    {message && <p className="text-sm text-accent" role="status">{message}</p>}
    {!versions && <section className="studio-panel">{error
      ? <button className="studio-secondary" onClick={() => { setError(''); setRevision((value) => value + 1) }}>Retry</button>
      : <p role="status">Loading studio…</p>}</section>}
    {versions && <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="grid min-w-0 gap-4">
        <form className="studio-panel grid gap-4" onSubmit={save}>
          <h2>{isDesign ? 'Design settings' : kind === 'audio' ? 'Narration' : 'Image direction'}</h2>
          <fieldset disabled={busy} className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Title<input required maxLength={160} value={draft.title} onChange={(event) => change({ title: event.target.value })} /></label>
              <label>Brand Kit version<select value={brandVersion} onChange={(event) => {
                setBrandVersion(event.target.value)
                const identity = brands.find((item) => item.id === event.target.value)?.identity
                if (identity && isDesign) change({ background: identity.background, foreground: identity.accent })
              }}>
                <option value="">None</option>
                {brands.map((item) => <option key={item.id} value={item.id}>Version {item.version_no}</option>)}
              </select></label>
            </div>
            {kind === 'image' && <>
              <label>Prompt<textarea aria-label="Prompt" required maxLength={3000} rows={5} value={draft.prompt} onChange={(e) => change({ prompt: e.target.value })} /></label>
              <label>Visual style<input maxLength={120} value={draft.style} onChange={(e) => change({ style: e.target.value })} /></label>
              <label>Aspect ratio<select value={draft.preset} onChange={(e) => change({ preset: e.target.value })}>
                <option value="square">1:1</option><option value="portrait">4:5</option><option value="wide">16:9</option>
              </select></label>
            </>}
            {kind === 'audio' && <>
              <button type="button" className="studio-secondary w-fit" onClick={importNarration}>Import reviewed narration</button>
              <label>Narration script<textarea aria-label="Narration script" required rows={6} maxLength={5000} value={draft.narration} onChange={(e) => change({ narration: e.target.value })} /></label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label>Language code<input required maxLength={30} value={draft.language} onChange={(e) => change({ language: e.target.value })} /></label>
                <label>Voice preference<input maxLength={100} value={draft.voice} onChange={(e) => change({ voice: e.target.value })} /></label>
                <label>Speed preference<input type="number" min={0.5} max={2} step={0.1} value={draft.speed} onChange={(e) => change({ speed: Number(e.target.value) })} /></label>
              </div>
            </>}
            {!isDesign && <label>{kind === 'audio' ? 'Verified narration audio' : 'Reference image'}
              <MediaPicker value={draft.referenceId} choices={scope} onChange={(id) => { change({ referenceId: id }); setDuration(0) }} />
            </label>}
            {isDesign && <>
              {templates.length > 0 && <label>Apply brand template<select value="" onChange={(event) => {
                const template = templates.find((row) => row.id === event.target.value)
                const identity = brands.find((row) => row.id === template?.configuration.brandVersionId)
                if (identity) {
                  setBrandVersion(identity.id)
                  change({ background: identity.identity.background, foreground: identity.identity.accent })
                } else setError('This template’s Brand Kit version is unavailable.')
              }}><option value="">Choose a template</option>
                {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
              </select></label>}
              <div className="flex flex-wrap items-end gap-3">
                {kind === 'carousel' ? <label>Canvas preset<select value={draft.preset} onChange={(e) => change({ preset: e.target.value })}>
                  <option value="square">1080 × 1080</option><option value="portrait">1080 × 1350</option>
                </select></label> : <p className="text-sm text-muted">1280 × 720</p>}
                <label>Background<input type="color" value={controls.background} onChange={(e) => changeControls({ background: e.target.value })} /></label>
                <label>Text color<input type="color" value={controls.foreground} onChange={(e) => changeControls({ foreground: e.target.value })} /></label>
                <label>Headline size<input type="number" min={24} max={130} value={controls.fontSize} onChange={(e) => changeControls({ fontSize: Number(e.target.value) })} /></label>
              </div>
              <div className="flex flex-wrap gap-2" aria-label={kind === 'carousel' ? 'Slides' : 'Variations'}>
                {draft.slides.map((item, index) => <button type="button" key={item.id} draggable={kind === 'carousel'}
                  onDragStart={(event) => event.dataTransfer.setData('text/cfa-slide', String(index))}
                  onDragOver={(event) => { if (kind === 'carousel') event.preventDefault() }}
                  onDrop={(event) => {
                    if (kind !== 'carousel') return
                    event.preventDefault()
                    const source = event.dataTransfer.getData('text/cfa-slide')
                    if (/^\d+$/.test(source)) reorderSlide(Number(source), index)
                  }}
                  className="studio-secondary" aria-pressed={activeSlide?.id === item.id} onClick={() => setSelectedSlide(index)}>
                  {kind === 'carousel' ? 'Slide' : 'Variation'} {index + 1}
                </button>)}
                <button type="button" className="studio-secondary" disabled={draft.slides.length >= 20} onClick={() => {
                  change({ slides: [...draft.slides, newSlide()] })
                  setSelectedSlide(draft.slides.length)
                }}>{kind === 'carousel' ? 'Add slide' : 'Add variation'}</button>
              </div>
              {activeSlide && <div className="grid gap-3 rounded-card border border-line p-4">
                <label>Headline<input required maxLength={160} value={activeSlide.headline} onChange={(e) => changeSlide({ headline: e.target.value })} /></label>
                <label>Body<textarea maxLength={1000} rows={3} value={activeSlide.body} onChange={(e) => changeSlide({ body: e.target.value })} /></label>
                <label>Background image<MediaPicker value={activeSlide.imageId} choices={images} onChange={(imageId) => changeSlide({ imageId })} /></label>
                <div className="flex flex-wrap gap-3">
                  <label>Image position<input type="range" min={0} max={100} value={controls.imagePosition} onChange={(e) => changeControls({ imagePosition: Number(e.target.value) })} /></label>
                  <label>Image scale<input type="range" min={100} max={200} value={controls.imageScale} onChange={(e) => changeControls({ imageScale: Number(e.target.value) })} /></label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="studio-secondary" onClick={() => reorderSlide(draft.slides.indexOf(activeSlide), draft.slides.indexOf(activeSlide) - 1)}>Move earlier</button>
                  <button type="button" className="studio-secondary" onClick={() => reorderSlide(draft.slides.indexOf(activeSlide), draft.slides.indexOf(activeSlide) + 1)}>Move later</button>
                  <button type="button" className="studio-secondary" disabled={draft.slides.length >= 20} onClick={() => {
                    change({ slides: [...draft.slides, { ...activeSlide, id: crypto.randomUUID() }] })
                    setSelectedSlide(draft.slides.length)
                  }}>Duplicate</button>
                  <button type="button" className="studio-secondary" onClick={() => {
                    change({ slides: draft.slides.filter((item) => item.id !== activeSlide.id) })
                    setSelectedSlide(0)
                  }}>Delete</button>
                </div>
              </div>}
            </>}
          </fieldset>
          <button className="studio-primary w-fit" disabled={busy || (isDesign && !draft.slides.length)}>{busy ? 'Working…' : 'Save new version'}</button>
        </form>
        {kind === 'audio' && <form className="studio-panel grid gap-3" onSubmit={savePronunciation}>
          <h2>Pronunciation dictionary</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Term<input name="term" required maxLength={120} /></label>
            <label>Pronunciation<input name="pronunciation" required maxLength={240} /></label>
          </div>
          <button className="studio-secondary w-fit" disabled={busy}>Save pronunciation</button>
          <ul>{dictionary.filter((entry) => entry.language === draft.language.toLowerCase()).map((entry) =>
            <li key={entry.id} className="break-words py-1 text-sm">{entry.term} · {entry.pronunciation}</li>)}</ul>
        </form>}
      </div>
      <div className="grid min-w-0 gap-4">
        <section className="studio-panel grid gap-3">
          <h2>Version history</h2>
          {versions.length ? <label>Saved version<select value={versionId} disabled={busy} onChange={(event) => {
            const version = versions.find((item) => item.id === event.target.value)
            if (!version) return
            if (!pristine && !window.confirm('Replace the current draft with this saved version?')) return
            setVersionId(version.id)
            setDraft({ ...blankDraft(projectName), ...version.configuration })
            setBrandVersion(version.brand_version_id ?? '')
            setSelectedSlide(0)
            setDuration(0)
          }}>{versions.map((version) => <option key={version.id} value={version.id}>Version {version.version_no}</option>)}</select></label>
          : <p className="text-sm text-muted">Your saved drafts appear here.</p>}
        </section>
        {isDesign ? <section className="studio-panel grid gap-3">
          <h2>Design preview</h2>
          {activeSlide ? <div className="grid content-center gap-2 overflow-hidden break-words rounded-card p-5"
            style={{ backgroundColor: controls.background, color: controls.foreground, aspectRatio: kind === 'thumbnail' ? '16 / 9' : draft.preset === 'portrait' ? '4 / 5' : '1' }}>
            <p className="font-heading text-lg font-bold">{activeSlide.headline || 'Headline'}</p><p className="text-sm">{activeSlide.body}</p>
          </div> : <p className="text-sm text-muted">Add a slide or variation to begin.</p>}
          {activeSlide?.imageId && images.some((image) => image.id === activeSlide.imageId) &&
            <PrivatePreview key={activeSlide.imageId} client={client} brandId={brandId} source={images.find((item) => item.id === activeSlide.imageId)!} />}
          {!pristine && <p className="text-sm text-muted">Save this version before exporting.</p>}
          <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" disabled={busy || !pristine || !activeSlide} onClick={() => exportDesign('png')}>Download PNG</button>
            {kind === 'thumbnail' ? <button className="studio-secondary" disabled={busy || !pristine || !activeSlide} onClick={() => exportDesign('jpeg')}>Download JPEG</button>
              : <>
                <button className="studio-secondary" disabled={busy || !pristine} onClick={() => exportDesign('pdf')}>Download PDF</button>
                <button className="studio-secondary" disabled={busy || !pristine} onClick={() => exportDesign('zip')}>Download ZIP</button>
              </>}
          </div>
        </section> : <section className="studio-panel grid gap-3">
          <h2>{kind === 'audio' ? 'Audio preview' : 'Reference preview'}</h2>
          {ref ? <PrivatePreview key={ref.id} client={client} brandId={brandId} source={ref} onDuration={setDuration} />
            : <p className="text-sm text-muted">Select verified media to preview it here.</p>}
          {kind === 'audio' && <>
            <button className="studio-secondary" disabled={busy || !pristine || duration < 100 || duration > 90000}
              onClick={addNarrationToTimeline}>Add saved audio to language timeline</button>
            <Link className="studio-link" to={`/projects/${projectId}/timeline`}>Open Timeline</Link>
          </>}
        </section>}
        {(kind === 'image' || kind === 'audio') && <CreativeOffers key={pristine ? saved.id : 'unsaved'}
          client={client} brandId={brandId} projectId={projectId} studio={kind}
          draftId={pristine ? saved.id : null} blocked={Boolean(draft.referenceId)} />}
        <MediaUpload client={client} brandId={brandId} onUploaded={() => setMediaRevision((value) => value + 1)} />
      </div>
    </div>}
  </div>
}
