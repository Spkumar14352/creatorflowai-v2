import { VariantStudios } from '../variants/VariantStudios'
import { Factory } from '../factory/Factory'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { appearances, readAppearance, type Appearance } from '../../app/appearance'
import { AcceptInvitation } from '../security/WorkspaceSecurity'
import { NotificationBell, NotificationCenter } from '../settings/Notifications'
import { settingsSnapshot, settingsDefaults } from '../settings/data'
import { Billing, WalletSummary } from '../billing/Billing'
import { Analytics, AnalyticsSummary } from '../analytics/Analytics'
import { studioTitles, type StudioKind } from '../creative/data'
import { productionSections, type ProductionSection } from '../production/catalog'
import { Account, Onboarding, ResetPassword } from './Account'
import { Dashboard, ProjectWizard, ProjectWorkspace } from './Projects'
import { loadProjects, loadTenants, organizeProject, writeProject, type Brand, type Project, type ProjectInput, type ProjectLibrary, type OrganizationChange } from './data'

const Admin = lazy(() => import('../admin/Admin').then((module) => ({ default: module.Admin })))
const CustomerSupport = lazy(() => import('../admin/Support').then((module) => ({ default: module.CustomerSupport })))
const Settings = lazy(() => import('../settings/Settings').then((module) => ({ default: module.Settings })))
const AgentManager = lazy(() => import('../agents/AgentManager').then((module) => ({ default: module.AgentManager })))
const PublishingStudio = lazy(() => import('../publishing/PublishingStudio').then((module) => ({ default: module.PublishingStudio })))
const ApprovalCenter = lazy(() => import('../approvals/ApprovalCenter').then((module) => ({ default: module.ApprovalCenter })))
const Assistant = lazy(() => import('../assistant/Assistant').then((module) => ({ default: module.Assistant })))
const Planner = lazy(() => import('../planner/Planner').then((module) => ({ default: module.Planner })))
const ProjectResearch = lazy(() => import('../research/ResearchStudio').then((module) => ({ default: module.ProjectResearch })))
const BrandKit = lazy(() => import('../creative/BrandKit').then((module) => ({ default: module.BrandKit })))
const CreativeStudio = lazy(() => import('../creative/CreativeStudio').then((module) => ({ default: module.CreativeStudio })))
const SceneProduction = lazy(() => import('../production/SceneProduction').then((module) => ({ default: module.SceneProduction })))
const Timeline = lazy(() => import('../production/Timeline').then((module) => ({ default: module.Timeline })))
const Storyboard = lazy(() => import('../production/Storyboard').then((module) => ({ default: module.Storyboard })))
const ProductionCatalog = lazy(() => import('../production/ProductionCatalog').then((module) => ({ default: module.ProductionCatalog })))

type Resource<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

function Loading({ label }: { label: string }) {
  return <section className="studio-panel" role="status">
    <p className="text-sm text-muted">{label}</p>
    <div aria-hidden="true" className="mt-4 h-8 w-2/3 rounded-control bg-raised motion-safe:animate-pulse" />
  </section>
}

function Failure({ message, retry }: { message: string; retry: () => void }) {
  return <section className="studio-panel grid gap-3">
    <p role="alert">{message}</p><button className="studio-secondary w-fit" onClick={retry}>Retry</button>
  </section>
}

function Shell({ appearance, onAppearanceChange, nav, tools, children }: {
  appearance: Appearance
  onAppearanceChange: (value: Appearance) => void
  nav?: ReactNode
  tools?: ReactNode
  children: ReactNode
}) {
  return <div className="min-h-screen">
    <a className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-panel focus:p-3" href="#studio-main">Skip to content</a>
    <header className="border-b border-line bg-panel">
      <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="grid size-10 place-items-center rounded-control bg-brand font-heading font-extrabold text-white">CF</span>
          <div><p className="font-heading font-extrabold">CreatorFlowAI V2</p><p className="text-xs text-muted">by ProdXStore</p></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">{tools}<label className="flex items-center gap-2 text-sm">Appearance
          <select className="studio-control capitalize" value={appearance} onChange={(event) => onAppearanceChange(readAppearance(event.target.value))}>
            {appearances.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label></div>
      </div>
    </header>
    <div className={nav ? 'mx-auto flex max-w-screen-2xl flex-col md:flex-row' : 'mx-auto max-w-screen-2xl'}>
      {nav}
      <main className="min-w-0 flex-1 px-5 py-8 sm:px-8" id="studio-main" tabIndex={-1}><Suspense fallback={<Loading label="Loading workspace page…" />}>{children}</Suspense></main>
    </div>
  </div>
}

function NewProject({ brand, save, client, workspace }: { brand: string;client:SupabaseClient;workspace:string; save: (input: ProjectInput) => Promise<void> }) {
  const [params] = useSearchParams()
  const [defaults,setDefaults]=useState<{format?:string;language?:string}|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    void settingsDefaults(client,workspace,abort.signal).then((data)=>{
      if(!abort.signal.aborted)setDefaults({format:data.format??undefined,language:data.language??undefined})
    },()=>{if(!abort.signal.aborted)setDefaults({})})
    return ()=>abort.abort()
  },[client,workspace])
  if(!defaults)return <Loading label="Loading project defaults…" />
  return <ProjectWizard brand={brand} initialLanguage={defaults.language} initialFormat={params.get('format') ?? defaults.format} initialName={params.get('name') ?? undefined} onSave={save} />
}

function WorkspacePlanner({client,brand,projects}:{client:SupabaseClient;brand:Brand;projects:Project[]}) {
  const [initial,setInitial]=useState<{zone?:string}|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    void settingsDefaults(client,brand.workspace_id,abort.signal).then((value)=>{
      if(!abort.signal.aborted)setInitial({zone:value.zone??undefined})
    },()=>{if(!abort.signal.aborted)setInitial({})})
    return ()=>abort.abort()
  },[client,brand.workspace_id])
  if(!initial)return <Loading label="Loading planner defaults…" />
  return <Planner client={client} brandId={brand.id} projects={projects} initialZone={initial.zone} />
}

function ProjectRoute({ brand, library, save, archive, organize }: {
  brand: string; library: ProjectLibrary
  organize: (change: OrganizationChange) => Promise<void>
  save: (id: string, input: ProjectInput) => Promise<void>
  archive: (project: Project) => Promise<void>
}) {
  const { projectId } = useParams()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function change(change: OrganizationChange) {
    setBusy(true)
    setError('')
    try { await organize(change) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not organize project.') }
    finally { setBusy(false) }
  }
  const project = library.projects.find((row) => row.id === projectId)
  if (!project) return <section className="studio-panel"><h1>Project unavailable</h1><p className="mt-2 text-muted">Choose a project from the current brand.</p></section>
  const favorite = library.favorites.has(project.id)
  return <div className="grid gap-6">
    {!project.archived_at && <div className="flex flex-wrap gap-2">
      <NavLink className="studio-secondary w-fit" to={`/projects/${project.id}/storyboard`}>Open storyboard</NavLink>
      <NavLink className="studio-secondary w-fit" to={`/projects/${project.id}/timeline`}>Open timeline</NavLink>
      <NavLink className="studio-secondary w-fit" to={`/projects/${project.id}/production`}>
        {project.content_type === 'documentary' ? 'Documentary Studio' : 'AI Video Studio'}
      </NavLink>
      <NavLink className="studio-secondary w-fit" to={`/projects/${project.id}/research`}>Research &amp; SEO</NavLink>
      {(Object.entries(studioTitles) as [StudioKind, string][]).map(([kind, title]) => <NavLink key={kind} className="studio-secondary w-fit"
        to={`/projects/${project.id}/creative/${kind}`}>{title}</NavLink>)}
    </div>}
    <ProjectWizard key={project.id} brand={brand} project={project}
      onSave={(input) => save(project.id, input)} onArchive={() => archive(project)} />
    <section className="studio-panel flex flex-wrap items-end gap-3" aria-label="Project organization">
      {!project.archived_at && <label>Move to folder<select disabled={busy} value={project.folder_id ?? ''} onChange={(event) => {
        void change({ action: 'move', id: project.id, folderId: event.target.value || null })
      }}>
        <option value="">Unfiled</option>
        {library.folders.map((folder) => <option value={folder.id} key={folder.id}>{folder.name}</option>)}
      </select></label>}
      <button className="studio-secondary" disabled={busy} aria-pressed={favorite} onClick={() => {
        void change({ action: favorite ? 'unfavorite' : 'favorite', id: project.id })
      }}>{favorite ? 'Remove favorite' : 'Add to favorites'}</button>
      {error && <p role="alert">{error}</p>}
    </section>
  </div>
}

function ProductionEditor({ client, brand, projects, editor }: {
  client: SupabaseClient; brand: Brand; projects: Project[]; editor: 'storyboard' | 'timeline' | 'production' | 'creative'
}) {
  const { projectId, kind } = useParams()
  const project = projects.find((row) => row.id === projectId && !row.archived_at)
  if (!project) return <p role="alert" className="studio-panel">Choose an active project from the current brand.</p>
  if (editor === 'production') return <SceneProduction key={project.id} client={client} brandId={brand.id}
    projectId={project.id} projectName={project.name} documentary={project.content_type === 'documentary'} />
  if (editor === 'creative') {
    if (!kind || !Object.hasOwn(studioTitles, kind)) return <p role="alert" className="studio-panel">Creative studio unavailable.</p>
    return <CreativeStudio key={project.id + kind} client={client} brandId={brand.id} projectId={project.id}
      projectName={project.name} kind={kind as StudioKind} />
  }
  const Editor = editor === 'storyboard' ? Storyboard : Timeline
  return <Editor key={project.id} client={client} brandId={brand.id} projectId={project.id} projectName={project.name} />
}

function BrandProjects({ client, brand }: { client: SupabaseClient; brand: Brand }) {
  const [projects, setProjects] = useState<Resource<ProjectLibrary>>({ status: 'loading' })
  const [revision, setRevision] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let active = true
    void loadProjects(client, brand.id).then((data) => {
      if (active) setProjects({ status: 'ready', data })
    }, (error: Error) => {
      if (active) setProjects({ status: 'error', message: error.message })
    })
    return () => { active = false }
  }, [brand.id, client, revision])

  function refresh() {
    setProjects({ status: 'loading' })
    setRevision((current) => current + 1)
  }

  async function save(input: ProjectInput, id: string | null) {
    const key = await writeProject(client, brand.id, id ? 'update' : 'create', id, input)
    refresh()
    navigate(id ? '/projects' : `/projects/${key}`, { replace: true })
  }

  async function archive(project: Project) {
    await writeProject(client, brand.id, project.archived_at ? 'restore' : 'archive', project.id)
    refresh()
    navigate('/projects', { replace: true })
  }

  async function organize(change: OrganizationChange) {
    await organizeProject(client, brand.id, change)
    setRevision((current) => current + 1)
  }

  if (projects.status === 'loading') return <Loading label="Loading projects…" />
  if (projects.status === 'error') return <Failure message={projects.message} retry={refresh} />
  return <Routes>
    <Route path="/dashboard" element={<Dashboard projects={projects.data.projects} brand={brand.name} analytics={<><WalletSummary client={client} workspace={brand.workspace_id} /><AnalyticsSummary client={client} brandId={brand.id} /></>} />} />
    <Route path="/projects" element={<ProjectWorkspace library={projects.data} organize={organize} />} />
    <Route path="/projects/new" element={<NewProject brand={brand.name} client={client} workspace={brand.workspace_id} save={(input) => save(input, null)} />} />
    <Route path="/projects/:projectId/storyboard" element={<ProductionEditor editor="storyboard" client={client} brand={brand} projects={projects.data.projects} />} />
    <Route path="/projects/:projectId/timeline" element={<ProductionEditor editor="timeline" client={client} brand={brand} projects={projects.data.projects} />} />
    <Route path="/projects/:projectId/production" element={<ProductionEditor editor="production" client={client} brand={brand} projects={projects.data.projects} />} />
    <Route path="/projects/:projectId/creative/:kind" element={<ProductionEditor editor="creative" client={client} brand={brand} projects={projects.data.projects} />} />
    <Route path="/analytics" element={<Analytics client={client} brandId={brand.id} brandName={brand.name} projects={projects.data.projects} />} />
    <Route path="/agents" element={<AgentManager client={client} brandId={brand.id} projects={projects.data.projects} />} />
    <Route path="/publishing" element={<PublishingStudio client={client} brandId={brand.id} projects={projects.data.projects} />} />
    <Route path="/approvals" element={<ApprovalCenter client={client} brandId={brand.id} projects={projects.data.projects} />} />
    <Route path="/assistant" element={<Assistant client={client} brandId={brand.id} projects={projects.data.projects} />} />
    <Route path="/content-factory" element={<Factory key={brand.id+"overview"} client={client} brandId={brand.id} section="overview" refreshProjects={refresh} />} />
    <Route path="/content-factory/series" element={<Factory key={brand.id+"series"} client={client} brandId={brand.id} section="series" refreshProjects={refresh} />} />
    <Route path="/virtual-vault" element={<Factory key={brand.id+"vault"} client={client} brandId={brand.id} section="vault" refreshProjects={refresh} />} />
    <Route path="/content-factory/topics" element={<Factory key={brand.id+"topics"} client={client} brandId={brand.id} section="topics" refreshProjects={refresh} />} />
    <Route path="/content-factory/pipeline" element={<Factory key={brand.id+"pipeline"} client={client} brandId={brand.id} section="pipeline" refreshProjects={refresh} />} />
    <Route path="/content-factory/schedules" element={<Factory key={brand.id+"schedules"} client={client} brandId={brand.id} section="schedules" refreshProjects={refresh} />} />
    <Route path="/repurpose" element={<VariantStudios key={brand.id+"repurpose"} client={client} brand={brand.id} projects={projects.data.projects} studio="repurpose" />} />
    <Route path="/dubbing" element={<VariantStudios key={brand.id+"dubbing"} client={client} brand={brand.id} projects={projects.data.projects} studio="dubbing" />} />
    <Route path="/products" element={<VariantStudios key={brand.id+"products"} client={client} brand={brand.id} projects={projects.data.projects} studio="products" />} />
    <Route path="/product-promotion" element={<VariantStudios key={brand.id+"promotion"} client={client} brand={brand.id} projects={projects.data.projects} studio="promotion" />} />
    <Route path="/planner" element={<WorkspacePlanner client={client} brand={brand} projects={projects.data.projects} />} />
    <Route path="/research" element={<ProjectResearch client={client} brandId={brand.id} projects={projects.data.projects} />} />
    <Route path="/projects/:projectId/research" element={<ProjectResearch client={client} brandId={brand.id} projects={projects.data.projects} />} />
    <Route path="/projects/:projectId" element={<ProjectRoute brand={brand.name} library={projects.data} organize={organize}
      save={(id, input) => save(input, id)} archive={archive} />} />
    <Route path="*" element={<Navigate to="/dashboard" replace />} />
  </Routes>
}

const productionRoutes = Object.entries(productionSections) as [ProductionSection, typeof productionSections[ProductionSection]][]

function BrandStudio({ client, brand, onBrandChange }: { client: SupabaseClient; brand: Brand; onBrandChange: (id: string) => void }) {
  return <Routes>
    <Route path="/billing" element={<Billing client={client} workspace={brand.workspace_id} />} />
    <Route path="/brand-kit" element={<BrandKit client={client} brand={brand} onBrandChange={onBrandChange} />} />
    {productionRoutes.map(([section, entry]) => <Route key={section} path={entry.path}
      element={<ProductionCatalog key={section} client={client} brand={brand} section={section} />} />)}
    <Route path="*" element={<BrandProjects client={client} brand={brand} />} />
  </Routes>
}

type ThemeProps = { appearance: Appearance; onAppearanceChange: (value: Appearance) => void }

function SignedIn({ client, ...theme }: ThemeProps & { client: SupabaseClient }) {
  const [tenant, setTenant] = useState<Resource<Awaited<ReturnType<typeof loadTenants>>>>({ status: 'loading' })
  const [selectedBrand, setSelectedBrand] = useState('')
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const location=useLocation()
  const [preferenceRevision,setPreferenceRevision]=useState(0)
  const [compact,setCompact]=useState(false)
  const [appearanceError,setAppearanceError]=useState('')
  const appearanceHandler=useRef(theme.onAppearanceChange)
  useEffect(()=>{appearanceHandler.current=theme.onAppearanceChange},[theme.onAppearanceChange])
  useEffect(()=>{
    const controller=new AbortController()
    void settingsSnapshot(client,undefined,controller.signal).then((value)=>{
      if(controller.signal.aborted)return
      if(value.personal)appearanceHandler.current(readAppearance(value.personal.appearance))
      document.documentElement.dataset.reducedMotion=String(value.personal?.preferences.reducedMotion===true)
      setCompact(value.personal?.preferences.sidebar==='compact')
    },()=>{})
    return ()=>{controller.abort();delete document.documentElement.dataset.reducedMotion}
  },[client,preferenceRevision])
  function changeAppearance(value:Appearance) {
    theme.onAppearanceChange(value)
    void client.rpc('cfa_settings_appearance',{p_appearance:value}).then(({error})=>{
      setAppearanceError(error?'Appearance was applied on this device. Account preference could not be saved.':'')
    })
  }

  useEffect(() => {
    let active = true
    void loadTenants(client).then(async (data) => {
      const first=data.brands[0]
      if(first) {
        const preferences=await settingsDefaults(client,first.workspace_id).catch(()=>null)
        const preferred=preferences?.brand
        if(active&&preferred&&data.brands.some((item)=>item.id===preferred&&item.workspace_id===first.workspace_id))
          setSelectedBrand((current)=>current||preferred)
      }
      if (active) setTenant({ status: 'ready', data })
    }, (failure: Error) => {
      if (active) setTenant({ status: 'error', message: failure.message })
    })
    return () => { active = false }
  }, [client, revision])

  function refresh() {
    setTenant({ status: 'loading' })
    setRevision((current) => current + 1)
  }

  async function signOut() {
    setError('')
    const { error } = await client.auth.signOut({ scope: 'local' })
    if (error) setError('Could not sign out. Please retry.')
  }

  const brand = tenant.status === 'ready'
    ? tenant.data.brands.find((item) => item.id === selectedBrand) ?? tenant.data.brands[0]
    : undefined
  const workspace=brand?.workspace_id??(tenant.status==='ready'?tenant.data.workspaces[0]?.id:undefined)
  const nav = <aside className={'flex flex-wrap items-start border-b border-line bg-panel py-4 md:min-h-[calc(100vh-73px)] md:shrink-0 md:flex-col md:border-r md:border-b-0 '+(compact?'gap-2 px-3 md:w-48':'gap-4 px-5 md:w-56')}>
    {brand && tenant.status === 'ready' && <>
      <label className="w-full text-sm">Brand<select className="studio-control mt-1 w-full" value={brand.id} onChange={(event) => {
        setSelectedBrand(event.target.value)
        navigate('/dashboard')
      }}>{tenant.data.brands.map((item) => <option key={item.id} value={item.id}>
        {tenant.data.workspaces.find((workspace) => workspace.id === item.workspace_id)?.name} / {item.name}
      </option>)}</select></label>
      <nav className="flex flex-wrap gap-2 md:w-full md:flex-col" aria-label="Studio">
        <NavLink className="studio-nav" to="/dashboard">Dashboard</NavLink>
        <NavLink className="studio-nav" to="/projects">Projects</NavLink>
        <NavLink className="studio-nav" to="/brand-kit">Brand Kit</NavLink>
        <NavLink className="studio-nav" to="/research">Research &amp; SEO</NavLink>
        <NavLink className="studio-nav" to="/assistant">AI Assistant</NavLink>
        <NavLink className="studio-nav" to="/content-factory">Content Factory</NavLink>
        <NavLink className="studio-nav" to="/repurpose">Repurposing</NavLink>
        <NavLink className="studio-nav" to="/dubbing">Dubbing</NavLink>
        <NavLink className="studio-nav" to="/products">Products</NavLink>
        <NavLink className="studio-nav" to="/product-promotion">Product Promotion</NavLink>
        <NavLink className="studio-nav" to="/planner">Content Planner</NavLink>
        <NavLink className="studio-nav" to="/approvals">Approval Center</NavLink>
        <NavLink className="studio-nav" to="/publishing">Social Publishing</NavLink>
        <NavLink className="studio-nav" to="/analytics">Analytics</NavLink>
        <NavLink className="studio-nav" to="/billing">Billing</NavLink>
        <NavLink className="studio-nav" to="/agents">AI Agents</NavLink>
        {productionRoutes.map(([section, entry]) => <NavLink className="studio-nav" key={section} to={entry.path}>{entry.label}</NavLink>)}
      </nav>
    </>}
    {!brand&&tenant.status==='ready'&&tenant.data.workspaces.length>0&&<NavLink className="studio-nav" to="/billing">Billing</NavLink>}
    <NavLink className="studio-nav" to="/settings">Settings</NavLink>
    {workspace&&<NavLink className="studio-nav" to="/support">Support</NavLink>}
    {appearanceError&&<p className="text-sm" role="status">{appearanceError}</p>}
    <button className="studio-link md:mt-auto" onClick={() => void signOut()}>Sign out</button>
    {error && <p role="alert">{error}</p>}
  </aside>
  return <Shell {...theme} onAppearanceChange={changeAppearance} nav={nav}
    tools={workspace&&<NotificationBell key={workspace} client={client} workspace={workspace} />}>
    {tenant.status === 'loading' ? <Loading label="Loading workspace…" />
      : tenant.status === 'error' ? <Failure message={tenant.message} retry={refresh} />
      : location.pathname==='/settings' ? <Settings key={workspace??'personal'} client={client} workspace={workspace} brandId={brand?.id}
        appearance={theme.appearance} apply={theme.onAppearanceChange} onSaved={()=>setPreferenceRevision((n)=>n+1)} />
      : location.pathname==='/support' && workspace ? <CustomerSupport key={workspace} client={client} workspace={workspace} />
      : location.pathname==='/notifications' && workspace ? <NotificationCenter key={workspace} client={client} workspace={workspace} selectBrand={setSelectedBrand} />
      : brand ? <BrandStudio key={brand.id} client={client} brand={brand} onBrandChange={(id) => {
        setSelectedBrand(id)
        refresh()
      }} />
      : tenant.data.workspaces.length ? <Routes>
        <Route path="/billing" element={<Billing client={client} workspace={tenant.data.workspaces[0].id}
          workspaceName={tenant.data.workspaces[0].name} />} />
        <Route path="*" element={<Failure message="Your account has no active brand. Ask a workspace owner to assign one." retry={refresh} />} />
      </Routes>
      : <Routes><Route path="/onboarding" element={<Onboarding client={client} onCreated={(id) => {
        setSelectedBrand(id)
        refresh()
        navigate('/dashboard', { replace: true })
      }} />} /><Route path="*" element={<Navigate to="/onboarding" replace />} /></Routes>}
  </Shell>
}

function StudioRoutes({ client, ...theme }: ThemeProps & { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null | undefined>()
  const [authError, setAuthError] = useState(false)
  const [retry, setRetry] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      setSession(next)
      setAuthError(false)
      if (event === 'PASSWORD_RECOVERY') navigate('/reset-password', { replace: true })
    })
    let active = true
    void client.auth.getSession().then(({ error }) => { if (active && error) setAuthError(true) })
    return () => { active = false; subscription.unsubscribe() }
  }, [client, navigate, retry])

  if (authError) return <Shell {...theme}><Failure message="Could not read your sign-in session." retry={() => {
    setAuthError(false)
    setSession(undefined)
    setRetry((value) => value + 1)
  }} /></Shell>
  if (session === undefined) return <Shell {...theme}><Loading label="Checking session…" /></Shell>
  if (!session) return <Shell {...theme}><Routes>
    <Route path="/sign-in" element={<Account client={client} />} />
    <Route path="/invite" element={<><p className="px-5 pb-4">Sign in with the invited email. After confirming a new email, reopen the original invitation link.</p><Account client={client} /></>} />
    <Route path="*" element={<Navigate to="/sign-in" replace />} />
  </Routes></Shell>
  return <Routes>
    <Route path="/reset-password" element={<Shell {...theme}><ResetPassword client={client} onDone={() => navigate('/dashboard', { replace: true })} /></Shell>} />
    <Route path="/invite" element={<Shell {...theme}><AcceptInvitation client={client} /></Shell>} />
    <Route path="/admin/*" element={<Shell {...theme}><Admin key={session.user.id} client={client} /></Shell>} />
    <Route path="*" element={<SignedIn key={session.user.id} client={client} {...theme} />} />
  </Routes>
}

export function Studio(props: ThemeProps & { client: SupabaseClient }) {
  return <BrowserRouter><StudioRoutes {...props} /></BrowserRouter>
}
