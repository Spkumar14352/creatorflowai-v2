import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { formats, languages, type Project, type ProjectInput, type ProjectLibrary, type OrganizationChange } from './data'

export function formatName(value: string) {
  return formats[value as keyof typeof formats] ?? value
}

function ProjectCards({ projects }: { projects: Project[] }) {
  return <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
    {projects.map((project) => <li key={project.id} className="studio-panel">
      <p className="text-sm font-medium text-accent">{formatName(project.content_type)}</p>
      <Link to={`/projects/${project.id}`} className="mt-2 block break-words font-heading text-lg font-bold hover:underline">{project.name}</Link>
      <p className="mt-2 line-clamp-2 break-words text-sm text-muted">{project.brief?.description || 'No brief added'}</p>
      <p className="mt-4 text-xs capitalize text-muted">{project.archived_at ? 'Archived' : project.status.replaceAll('_', ' ')}</p>
    </li>)}
  </ul>
}

export function Dashboard({ projects, brand, analytics }: { projects: Project[]; brand: string; analytics?: ReactNode }) {
  const active = projects.filter((project) => !project.archived_at)
  return <div className="grid gap-8">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div><p className="text-sm text-muted">{brand}</p><h1>Welcome to your studio.</h1></div>
      <Link className="studio-primary" to="/projects/new">Create project</Link>
    </header>
    <section className="studio-panel bg-raised">
      <h2>One idea. Endless possibilities.</h2>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link className="studio-secondary" to="/projects/new?format=short_video">Short-form video</Link>
        <Link className="studio-secondary" to="/projects/new?format=documentary">Documentary</Link>
        <Link className="studio-secondary" to="/projects/new?format=carousel">Carousel</Link>
      </div>
    </section>
    {analytics}
    <section className="grid gap-4">
      <div className="flex items-center justify-between gap-4"><h2>Recent projects</h2><Link className="studio-link" to="/projects">View all</Link></div>
      {active.length ? <ProjectCards projects={active.slice(0, 6)} /> : <p className="studio-panel text-muted">Create your first project to get started.</p>}
    </section>
  </div>
}

export function ProjectWorkspace({ library, organize }: {
  library: ProjectLibrary
  organize: (change: OrganizationChange) => Promise<void>
}) {
  const { projects, folders, favorites } = library
  const [folder, setFolder] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await organize({ action: 'create_folder', name: folderName.trim() })
      setFolderName('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not create the folder.')
    } finally {
      setBusy(false)
    }
  }

  const [search, setSearch] = useState('')
  const [archived, setArchived] = useState(false)
  const [format, setFormat] = useState('')
  const [list, setList] = useState(false)
  const visible = projects.filter((project) => Boolean(project.archived_at) === archived &&
    (!format || project.content_type === format) &&
    (!favoriteOnly || favorites.has(project.id)) &&
    (!folder || (folder === 'unfiled' ? !project.folder_id : project.folder_id === folder)) && project.name.toLowerCase().includes(search.trim().toLowerCase()))
  return <div className="grid gap-6">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <h1>Projects</h1><Link className="studio-primary" to="/projects/new">Create project</Link>
    </header>
    <div className="studio-panel">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1">Search projects<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Format<select value={format} onChange={(event) => setFormat(event.target.value)}>
          <option value="">All formats</option>
          {Object.entries(formats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Status<select value={archived ? 'archive' : 'active'} onChange={(event) => setArchived(event.target.value === 'archive')}>
          <option value="active">Active</option><option value="archive">Archived</option>
        </select></label>
        <label>Folder<select aria-label="Filter by folder" value={folder} onChange={(event) => setFolder(event.target.value)}>
          <option value="">All folders</option><option value="unfiled">Unfiled</option>
          {folders.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <button className="studio-secondary" aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly(!favoriteOnly)}>Favorites</button>
        <button className="studio-secondary" aria-pressed={list} onClick={() => setList(!list)}>{list ? 'Grid view' : 'List view'}</button>
      </div>
    </div>
    <details className="studio-panel">
      <summary className="cursor-pointer font-medium">New folder</summary>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={createFolder}>
        <label>Folder name<input required maxLength={100} value={folderName} onChange={(event) => setFolderName(event.target.value)} /></label>
        <button className="studio-secondary" disabled={busy}>Create folder</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
    {visible.length === 0 ? <p role="status" className="studio-panel text-muted">No projects found.</p> : list
      ? <ul className="studio-panel divide-y divide-line">{visible.map((project) => <li key={project.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <Link to={`/projects/${project.id}`} className="studio-link break-all">{project.name}</Link><span className="text-sm text-muted">{formatName(project.content_type)}</span>
      </li>)}</ul>
      : <ProjectCards projects={visible} />}
  </div>
}

const steps = ['Content format', 'Creative brief', 'Production settings', 'Review'] as const

export function ProjectWizard({ brand, initialFormat, initialName, initialLanguage, project, onSave, onArchive }: {
  brand: string
  initialFormat?: string
  initialName?: string
  initialLanguage?: string
  project?: Project
  onSave: (input: ProjectInput) => Promise<void>
  onArchive?: () => Promise<void>
}) {
  const [step, setStep] = useState(0)
  const [input, setInput] = useState<ProjectInput>({
    name: project?.name ?? initialName?.slice(0, 120) ?? '',
    format: project?.content_type ?? (initialFormat && Object.hasOwn(formats, initialFormat) ? initialFormat : ''),
    description: project?.brief?.description ?? '',
    language: project?.brief?.language ?? (initialLanguage && Object.hasOwn(languages, initialLanguage) ? initialLanguage as ProjectInput['language'] : 'en'),
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmArchive, setConfirmArchive] = useState(false)
  const isReview = step === steps.length - 1

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isReview) {
      if (step === 0 && !input.format) return
      if (step === 1 && !input.name.trim()) { setError('Enter a project name.'); return }
      setError('')
      setStep(step + 1)
      return
    }
    await run(() => onSave({ ...input, name: input.name.trim() }))
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save your changes.') }
    finally { setBusy(false) }
  }

  if (project?.archived_at) return <section className="studio-panel grid gap-4">
    <h1>{project.name}</h1><p className="text-muted">This project is archived.</p>
    {onArchive && <button className="studio-secondary w-fit" disabled={busy} onClick={() => void run(onArchive)}>Restore project</button>}
    {error && <p role="alert">{error}</p>}
  </section>

  return <div className="grid gap-6">
    <header><Link className="studio-link text-sm" to="/projects">Back to projects</Link><h1 className="mt-2">{project ? 'Edit project' : 'Create new project'}</h1></header>
    <div className="grid items-start gap-4 lg:grid-cols-[12rem_minmax(0,1fr)_14rem]">
      <ol className="studio-panel grid gap-2" aria-label="Project setup steps">
        {steps.map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined}
          className={step === index ? 'font-bold text-accent' : 'text-sm text-muted'}>{index + 1}. {label}</li>)}
      </ol>
      <form className="studio-panel grid gap-5" onSubmit={submit}>
        <h2 tabIndex={-1} ref={(element) => { element?.focus({ preventScroll: true }) }} key={step}>{steps[step]}</h2>
        {step === 0 && <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-2 text-sm text-muted">What are you creating?</legend>
          {Object.entries(formats).map(([key, label]) => <label className="studio-option" key={key}>
            <input type="radio" name="format" value={key} checked={input.format === key}
              onChange={() => setInput({ ...input, format: key })} />{label}
          </label>)}
        </fieldset>}
        {step === 1 && <>
          <label>Project name<input required value={input.name} maxLength={120} onChange={(event) => setInput({ ...input, name: event.target.value })} /></label>
          <label>Brief<textarea rows={5} value={input.description} maxLength={3000} onChange={(event) => setInput({ ...input, description: event.target.value })} /></label>
        </>}
        {step === 2 && <label>Content language<select value={input.language} onChange={(event) => setInput({ ...input, language: event.target.value as ProjectInput['language'] })}>
          {Object.entries(languages).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>}
        {isReview && <dl className="grid gap-3 break-words">
          <div><dt className="text-muted">Project</dt><dd>{input.name}</dd></div>
          <div><dt className="text-muted">Format and language</dt><dd>{formatName(input.format)} · {languages[input.language]}</dd></div>
          <div><dt className="text-muted">Brief</dt><dd className="whitespace-pre-wrap">{input.description || 'No brief added'}</dd></div>
        </dl>}
        {error && <p role="alert">{error}</p>}
        <div className="flex justify-between gap-3">
          <button type="button" className="studio-secondary" disabled={step === 0 || busy} onClick={() => { setError(''); setStep(step - 1) }}>Back</button>
          <button className="studio-primary" disabled={busy || (step === 0 && !input.format)}>
            {busy ? 'Saving…' : isReview ? project ? 'Save changes' : 'Create project' : 'Continue'}
          </button>
        </div>
      </form>
      <aside className="studio-panel grid gap-3 text-sm">
        <h2>Project snapshot</h2><p className="break-words">{input.name || 'Untitled project'}</p><p className="text-muted">{brand} · {input.format ? formatName(input.format) : 'Select a format'}</p>
        {onArchive && (confirmArchive ? <div className="grid gap-2">
          <p>Archive this project?</p>
          <button className="studio-secondary" disabled={busy} onClick={() => void run(onArchive)}>Confirm archive</button>
          <button className="studio-link" disabled={busy} onClick={() => setConfirmArchive(false)}>Cancel</button>
        </div> : <button className="studio-link text-left" onClick={() => setConfirmArchive(true)}>Archive project</button>)}
      </aside>
    </div>
  </div>
}
