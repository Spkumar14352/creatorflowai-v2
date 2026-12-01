import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js'
import type { Project } from '../studio/data'
import { blankDraft, blankSource, fromVersion, loadResearch, researchFields, seoFields, seoFile, sourceUrl,
  type Draft, type Source, type Version } from './data'

type Section = 'discover' | 'audience' | 'keywords' | 'competitors' | 'titles' | 'seo' | 'sources'
const sections: Record<Section, string> = {
  discover: 'Discover', audience: 'Audience', keywords: 'Keywords', competitors: 'Competitors',
  titles: 'Titles & hooks', seo: 'SEO package', sources: 'Sources',
}
const languageOptions = { en: 'English', te: 'Telugu', hi: 'Hindi', other: 'Other language' }

type Props = { client: SupabaseClient; brandId: string; projects: Project[] }

export function ProjectResearch(props: Props) {
  const { projectId } = useParams()
  if (projectId && !props.projects.some((project) => project.id === projectId && !project.archived_at)) {
    return <p role="alert" className="studio-panel">Choose an active project in this brand.</p>
  }
  return <ResearchStudio key={projectId ?? 'brand-research'} {...props} projectId={projectId ?? ''} />
}

function ResearchStudio({ client, brandId, projectId, projects }: Props & { projectId: string }) {
  const [params] = useSearchParams()
  const pinned = params.get('version') ?? ''
  const [draft, setDraft] = useState(() => blankDraft(projectId))
  const [base, setBase] = useState<Version | null>(null)
  const [history, setHistory] = useState<Version[]>([])
  const [loading, setLoading] = useState(true)
  const [historyPage, setHistoryPage] = useState(0)
  const [historyError, setHistoryError] = useState('')
  const [reload, setReload] = useState(0)
  const [section, setSection] = useState<Section>('discover')
  const [results, setResults] = useState<Source[]>([])
  const [discoveryStatus, setDiscoveryStatus] = useState('')
  const [searching, setSearching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const request = useRef<{ signature: string; id: string } | null>(null)
  const searchRequest = useRef<AbortController | null>(null)
  const activeProjects = projects.filter((project) => !project.archived_at)
  const dirty = JSON.stringify(base ? fromVersion(base) : blankDraft(projectId)) !== JSON.stringify(draft)

  useEffect(() => {
    const controller = new AbortController()
    void loadResearch(client, brandId, projectId, controller.signal, historyPage, reload === 0 ? pinned : '').then((rows) => {
      if (!controller.signal.aborted) {
        setHistory(rows)
        if (pinned && reload === 0) {
          const exact = rows.find((row) => row.id === pinned)
          if (exact) {
            setBase(exact)
            setDraft(fromVersion(exact))
            setSection('seo')
          }
        }
        setLoading(false)
      }
    }, (failure: Error) => {
      if (!controller.signal.aborted) {
        setHistoryError(failure.message)
        setLoading(false)
      }
    })
    return () => controller.abort()
  }, [brandId, client, historyPage, projectId, reload, pinned])

  useEffect(() => () => searchRequest.current?.abort(), [])

  function refresh(page = 0) {
    setLoading(true)
    setHistoryError('')
    setHistoryPage(page)
    setReload((value) => value + 1)
  }

  function load(version: Version | null) {
    if (dirty && !window.confirm('Discard your unsaved research edits?')) return
    setBase(version)
    setDraft(version ? fromVersion(version) : blankDraft(projectId))
    setResults([])
    setDiscoveryStatus('')
    setError('')
    setMessage('')
    request.current = null
  }

  function editSource(index: number, change: Partial<Source>) {
    setDraft((current) => ({ ...current, citations: current.citations.map((source, position) =>
      position === index ? { ...source, ...change, ...(change.url !== undefined && { retrievedAt: '' }) } : source) }))
  }

  function addSource(source = blankSource()) {
    setDraft((current) => current.citations.length >= 20 ? current : { ...current, citations: [...current.citations, source] })
    setSection('sources')
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const controller = new AbortController()
    searchRequest.current?.abort()
    searchRequest.current = controller
    setSearching(true)
    setResults([])
    setDiscoveryStatus('')
    setSection('discover')
    try {
      const { data, error } = await client.functions.invoke<{ provider: string; citations: Source[] }>('research-sources', {
        body: { brandId, query: draft.topic.trim(), language: draft.language.split('-')[0] }, signal: controller.signal,
      })
      if (error) throw error
      if (!data || !Array.isArray(data.citations)) throw new Error('The source returned an unsupported response.')
      if (!controller.signal.aborted) {
        setResults(data.citations.filter((source) => sourceUrl(source.url)))
        setDiscoveryStatus(data.citations.length ? `Sources returned by ${data.provider}.` : 'No matching sources were returned.')
      }
    } catch (failure) {
      let reason = 'Online discovery is unavailable. You can add citation URLs manually.'
      if (failure instanceof FunctionsHttpError) {
        try {
          const response = await failure.context.json()
          if (typeof response?.error === 'string') reason = response.error
        } catch { /* Use the fallback when the gateway returns plain text. */ }
      }
      if (!controller.signal.aborted) setDiscoveryStatus(reason)
    } finally {
      if (!controller.signal.aborted) setSearching(false)
    }
  }

  async function save() {
    const citations = draft.citations.map((item) => ({ ...item, url: sourceUrl(item.url.trim()) ?? '', title: item.title.trim() }))
    const topic = draft.topic.trim()
    const hasSeo = Object.values(draft.seo).some((value) => value.trim())
    if (!topic || !/^[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/.test(draft.language)
      || citations.some((source) => !source.title || !source.url) || (hasSeo && (!draft.project || !draft.seo.title.trim()))) {
      setError('Enter a topic and valid language code. Citations need a title and HTTPS URL, and an SEO package needs a project and video title.')
      return
    }
    const { title, description, hook, hashtags, tags, outline, thumbnail } = draft.seo
    const p_seo = hasSeo ? { title, description, hook, hashtags, tags, outline, thumbnail } : null
    const body = {
      p_brand: brandId, p_project: draft.project || null, p_base: base?.id ?? null,
      p_topic: topic, p_language: draft.language, p_notes: draft.notes, p_sources: citations, p_seo,
    }
    const signature = JSON.stringify(body)
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const { data, error } = await client.rpc('cfa_save_research', { ...body, p_request: request.current.id })
      if (error || !data) throw error ?? new Error('Save was not confirmed.')
      const rows = await loadResearch(client, brandId, projectId, AbortSignal.timeout(8000))
      const saved = rows.find((item) => item.id === data)
      if (saved) {
        setBase(saved)
        setDraft(fromVersion(saved))
      }
      setHistory(rows)
      setHistoryPage(0)
      setMessage(saved ? 'Research version saved.' : 'Save confirmed. Reload history to open the saved version.')
    } catch (failure) {
      const code = (failure as { code?: string } | null)?.code
      setError(code === '42501' ? 'Your brand role cannot save research.'
        : code === '40001' ? 'A newer version exists. Keep a copy of your edits and refresh history.'
          : code === '22023' ? 'A topic, citation, or SEO field did not pass validation.'
            : 'Could not confirm the save. Retry the same draft to avoid making a duplicate.')
    } finally { setSaving(false) }
  }

  function exportSeo() {
    if (!base || dirty) return
    const file = seoFile(base)
    const url = URL.createObjectURL(new Blob([file.content], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.filename
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const textField = (key: keyof Draft['notes']) => <label key={key}>{researchFields[key]}<textarea rows={4} maxLength={5000}
    value={draft.notes[key]} onChange={(event) => setDraft({ ...draft, notes: { ...draft.notes, [key]: event.target.value } })} /></label>
  const seoField = (key: keyof Draft['seo']) => <label key={key}>{seoFields[key]}<textarea aria-label={seoFields[key]} rows={key === 'title' ? 2 : 4}
    maxLength={key === 'title' ? 180 : 5000} value={draft.seo[key]}
    onChange={(event) => setDraft({ ...draft, seo: { ...draft.seo, [key]: event.target.value } })} /></label>

  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        {projectId && <Link className="studio-link text-sm" to={`/projects/${projectId}`}>Back to project</Link>}
        <h1>Content Research & SEO</h1>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="studio-secondary" disabled={saving || draft.citations.length >= 20} onClick={() => addSource()}>Add source</button>
        <button className="studio-secondary" onClick={() => setSection('seo')}>SEO package</button>
        {base && <Link className="studio-secondary"
          to={`/assistant?research=${encodeURIComponent(base.id)}&project=${encodeURIComponent(base.project_id ?? '')}`}>Use saved research in Assistant</Link>}
      </div>
    </header>
    <form className="studio-panel" onSubmit={search}>
      <fieldset disabled={saving} className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_auto]">
        <label>Research topic<input required maxLength={180} value={draft.topic} onChange={(event) => setDraft({ ...draft, topic: event.target.value })} /></label>
        <label>Platform<select value={draft.notes.platform} onChange={(event) => setDraft({ ...draft, notes: { ...draft.notes, platform: event.target.value } })}>
          {['YouTube','Instagram','TikTok','LinkedIn','Other'].map((platform) => <option key={platform}>{platform}</option>)}
        </select></label>
        <label>Language<select value={Object.hasOwn(languageOptions, draft.language) ? draft.language : 'other'} onChange={(event) =>
          setDraft({ ...draft, language: event.target.value === 'other' ? '' : event.target.value })}>
          {Object.entries(languageOptions).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Target region<input maxLength={100} value={draft.notes.region}
          onChange={(event) => setDraft({ ...draft, notes: { ...draft.notes, region: event.target.value } })} /></label>
        <button className="studio-primary" disabled={searching || draft.topic.trim().length < 3}>{searching ? 'Searching…' : 'Find sources'}</button>
        {!Object.hasOwn(languageOptions, draft.language) && <label>Language code<input value={draft.language} maxLength={30}
          onChange={(event) => setDraft({ ...draft, language: event.target.value })} /></label>}
      </fieldset>
    </form>

    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <section className="studio-panel grid min-w-0 gap-4">
        <nav className="flex flex-wrap gap-2 border-b border-line pb-3" aria-label="Research sections">
          {Object.entries(sections).map(([key,label]) => <button key={key} type="button"
            className={section === key ? 'studio-primary' : 'studio-secondary'}
            aria-pressed={section === key} onClick={() => setSection(key as Section)}>{label}</button>)}
        </nav>
        <fieldset className="grid min-w-0 gap-4" disabled={saving}>
          {section === 'discover' && <>
            <h2>Topic discovery</h2>
            {searching && <p role="status">Looking up sources…</p>}
            {discoveryStatus && <p className="text-sm text-muted" role="status">{discoveryStatus}</p>}
            {results.length > 0 && <ul className="grid gap-3 sm:grid-cols-2">
              {results.map((result) => <li key={result.url} className="grid min-w-0 gap-2 break-words rounded-card bg-raised p-4">
                <a href={sourceUrl(result.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="studio-link">{result.title}</a>
                <p className="text-sm text-muted">{result.snippet}</p>
                <p className="text-xs text-muted">Retrieved <time dateTime={result.retrievedAt}>{new Date(result.retrievedAt).toLocaleString()}</time></p>
                <button type="button" className="studio-secondary w-fit"
                  disabled={draft.citations.length >= 20 || draft.citations.some((source) => source.url === result.url)}
                  onClick={() => addSource(result)}>Attach citation</button>
              </li>)}
            </ul>}
            {textField('opportunities')}
          </>}
          {section === 'audience' && <><h2>Audience and goal</h2>{textField('audience')}{textField('goal')}</>}
          {section === 'keywords' && <><h2>Keywords and search intent</h2>
            <p className="text-sm text-muted">Candidate terms are editorial notes. Search-volume and competition data are unavailable.</p>
            {textField('keywords')}{textField('intent')}</>}
          {section === 'competitors' && <><h2>Competitor research</h2>{textField('competitors')}</>}
          {section === 'titles' && <><h2>Titles and hooks</h2>{seoField('title')}{seoField('hook')}{seoField('thumbnail')}</>}
          {section === 'seo' && <>
            <h2>SEO package</h2>
            {Object.keys(seoFields).map((key) => seoField(key as keyof SeoFields))}
            <button type="button" className="studio-secondary w-fit" disabled={dirty || !base?.seo_packages.length}
              onClick={exportSeo}>Export saved SEO JSON</button>
          </>}
          {section === 'sources' && <>
            <h2>Sources and citations</h2>
            {draft.citations.length === 0 && <p className="text-sm text-muted">Add a citation URL or attach a discovery result.</p>}
            {draft.citations.map((source, index) => <div className="grid min-w-0 gap-3 rounded-card border border-line p-4" key={index}>
              <label>Citation {index + 1} title<input value={source.title} maxLength={240} onChange={(event) => editSource(index, { title: event.target.value })} /></label>
              <label>Source URL<input type="url" value={source.url} maxLength={2000} onChange={(event) => editSource(index, { url: event.target.value })} /></label>
              <label>Evidence notes<textarea rows={3} maxLength={2000} value={source.snippet} onChange={(event) => editSource(index, { snippet: event.target.value })} /></label>
              {source.retrievedAt && <p className="text-xs text-muted">Recorded retrieval <time dateTime={source.retrievedAt}>{new Date(source.retrievedAt).toLocaleString()}</time></p>}
              {sourceUrl(source.url) && <a className="studio-link" href={sourceUrl(source.url) ?? undefined} target="_blank" rel="noopener noreferrer">Open source</a>}
              <button type="button" className="studio-secondary w-fit" onClick={() => setDraft({
                ...draft, citations: draft.citations.filter((_, position) => position !== index),
              })}>Remove citation {index + 1}</button>
            </div>)}
          </>}
        </fieldset>
      </section>
      <aside className="grid min-w-0 gap-4">
        <section className="studio-panel grid gap-3">
          <h2>Research brief</h2>
          <label>Linked project<select value={draft.project} disabled={saving || Boolean(projectId)}
            onChange={(event) => setDraft({ ...draft, project: event.target.value })}>
            <option value="">No project</option>
            {activeProjects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}
          </select></label>
          <p className="text-sm text-muted">{draft.citations.length} attached citations</p>
          {base && <p className="text-sm text-muted">Research version {base.version_no}</p>}
          {message && <p className="text-sm text-accent" role="status">{message}</p>}
          {error && <p className="text-sm" role="alert">{error}</p>}
          <button className="studio-primary" disabled={saving || !draft.topic.trim() || (base !== null && !dirty)}
            onClick={() => void save()}>{saving ? 'Saving…' : 'Save research version'}</button>
        </section>
        <section className="studio-panel grid gap-3">
          <h2>Research history</h2>
          <button className="studio-secondary w-fit" disabled={saving} onClick={() => load(null)}>New brief</button>
          {loading ? <p role="status" className="text-sm text-muted">Loading history…</p> : historyError ? <>
            <p role="alert">{historyError}</p><button className="studio-secondary w-fit" onClick={() => refresh(historyPage)}>Retry</button>
          </> : history.length ? <ul className="grid gap-2">
            {history.slice(0, 30).map((version) => <li key={version.id}>
              <button className="studio-link break-words text-left text-sm" aria-pressed={base?.id === version.id} disabled={saving}
                onClick={() => load(version)}>{version.topic} · v{version.version_no}</button>
            </li>)}
          </ul> : <p className="text-sm text-muted">No saved research on this page.</p>}
          {!loading && !historyError && (historyPage > 0 || history.length > 30) && <div className="flex flex-wrap gap-2">
            <button className="studio-secondary" disabled={historyPage === 0} onClick={() => refresh(historyPage - 1)}>Newer</button>
            <button className="studio-secondary" disabled={history.length <= 30} onClick={() => refresh(historyPage + 1)}>Older</button>
          </div>}
        </section>
      </aside>
    </div>
  </div>
}

type SeoFields = typeof seoFields
