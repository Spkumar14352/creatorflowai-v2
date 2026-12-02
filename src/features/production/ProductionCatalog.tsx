import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildVideoPackage } from './exportPackage'
import { requestMediaDownload } from './media'
import { MediaUpload } from './MediaUpload'
import { ResumableMedia } from './ResumableMedia'
import { RenderJobs } from './RenderJobs'
import { MediaVersions } from './MediaVersions'
import {
  loadCatalog, pageSize, productionSections, type Catalog, type ProductionSection,
} from './catalog'

type CatalogState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; catalog: Catalog }

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function humanize(value: string) {
  return value.replaceAll('_', ' ')
}

function CatalogRows({ client, brandId, catalog, refresh, grid }: {
  client: SupabaseClient; brandId: string; catalog: Catalog; refresh: () => void; grid:boolean
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState('')
  const [downloading, setDownloading] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState('')

  async function download(row: { id: string; asset_id: string }) {
    setDownloading(row.id)
    setDownloadError('')
    try {
      const url = await requestMediaDownload(client, brandId, row.asset_id, row.id, AbortSignal.timeout(20_000))
      window.location.assign(url)
    } catch {
      setDownloadError('Could not authorize this export download. Check staging configuration and access.')
    } finally {
      setDownloading(null)
    }
  }

  async function downloadPackage(id:string) {
    setDownloading(id);setDownloadError('')
    try {
      const zip=await buildVideoPackage(client,brandId,id,AbortSignal.timeout(45_000))
      const href=URL.createObjectURL(zip)
      const link=document.createElement('a')
      link.href=href;link.download='creatorflow-export-'+id+'.zip';link.click()
      window.setTimeout(()=>URL.revokeObjectURL(href),2000)
    } catch {setDownloadError('The package could not be verified. Check artifact access and package limits.')}
    finally {setDownloading(null)}
  }

  async function cancel(id: string) {
    if (cancelling || !window.confirm('Cancel this queued job and release its reserved credits?')) return
    setCancelling(id)
    setCancelError('')
    try {
      const { error } = await client.rpc('cfa_cancel_queued_scene', { p_job: id, p_brand: brandId })
      if (error) throw error
      refresh()
    } catch {
      setCancelError('Could not cancel this job. It may already be processing, or you may lack billing authority.')
    } finally {
      setCancelling(null)
    }
  }
  return <>{(cancelError || downloadError) && <p className="mt-3" role="alert">{cancelError || downloadError}</p>}<ul className={grid?'grid gap-3 sm:grid-cols-2 xl:grid-cols-3':'divide-y divide-line'}>
    {catalog.rows.slice(0, pageSize).map((row) => {
      const title = 'name' in row ? row.name : humanize('job_type' in row ? row.job_type : row.export_type)
      const detail = 'category' in row ? humanize(row.category) : humanize(row.status)
      return <li key={row.id} className={grid?'min-w-0 rounded-card border border-line p-3':'py-4'}>
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <div className="min-w-0">
            <p className={catalog.section === 'media' ? 'break-words font-semibold' : 'break-words font-semibold capitalize'}>{title}</p>
            <p className="text-sm capitalize text-muted">{detail}</p>
            {'progress' in row && row.progress !== null && <p className="text-sm text-muted">{row.progress}% reported progress</p>}
            {'verified_at' in row && row.status === 'verified' && row.verified_at && <p className="text-sm text-muted">
              Verified <time dateTime={row.verified_at}>{dateFormat.format(new Date(row.verified_at))}</time>
            </p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <time className="text-sm text-muted" dateTime={row.created_at}>{dateFormat.format(new Date(row.created_at))}</time>
            {'job_type' in row && ['scene_video','image_generate','audio_narration','assistant_text'].includes(row.job_type) && row.status === 'queued' &&
              <button className="studio-secondary" disabled={cancelling !== null} onClick={() => void cancel(row.id)}>Cancel queued job</button>}
            {'job_type' in row && row.job_type === 'scene_video' && row.status === 'failed' && row.job_events?.some((event) => event.safe_details.retrySafe) &&
              <Link className="studio-secondary" to={`/projects/${row.project_id}/production?retry=${row.id}`}>Review retry</Link>}
            {'asset_versions' in row && ['verified','completed'].includes(row.status) && row.asset_versions && <button
              className="studio-secondary" disabled={downloading !== null} onClick={() => {
                if (row.asset_versions) void download(row.asset_versions)
              }}>{'job_type' in row ? 'Download job output' : 'Download export'}</button>}
            {'export_type' in row && row.status==='verified' && row.asset_versions && row.export_type==='timeline_mp4'&&
              <button className="studio-secondary" disabled={downloading!==null} onClick={()=>void downloadPackage(row.id)}>Download video package</button>}
            {'export_type' in row && row.status==='verified' && row.export_type!=='review_asset'&&
              <Link className="studio-secondary" to={`/publishing?export=${encodeURIComponent(row.id)}`}>Open publishing</Link>}
            {'asset_versions' in row && row.asset_versions && ['verified','completed'].includes(row.status) &&
              <Link className="studio-secondary" to={'job_type' in row
                ? `/approvals?asset=${encodeURIComponent(row.asset_versions.id)}&project=${encodeURIComponent(row.project_id)}`
                : `/approvals?export=${encodeURIComponent(row.id)}`}>Submit for review</Link>}
            {'name' in row && <button className="studio-secondary" aria-expanded={expanded === row.id}
              aria-label={`Versions for ${row.name}`} onClick={() => setExpanded(expanded === row.id ? null : row.id)}>Versions</button>}
          </div>
        </div>
        {expanded === row.id && <MediaVersions client={client} brandId={brandId} assetId={row.id} />}
      </li>
    })}
  </ul></>
}

export function ProductionCatalog({ client, brand, section }: {
  client: SupabaseClient
  brand: { id: string; name: string }
  section: ProductionSection
}) {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [page, setPage] = useState(0)
  const [grid,setGrid]=useState(false)
  const [search,setSearch]=useState('')
  const [category,setCategory]=useState('')
  const [revision, setRevision] = useState(0)
  const copy = productionSections[section]

  useEffect(() => {
    const request = new AbortController()
    void loadCatalog(client, section, brand.id, page, request.signal,{search,category}).then((catalog) => {
      if (!request.signal.aborted) setState({ status: 'ready', catalog })
    }, (error: unknown) => {
      if (!request.signal.aborted) setState({
        status: 'error', message: error instanceof Error ? error.message : 'Could not load these records.',
      })
    })
    return () => request.abort()
  }, [client, section, brand.id, page, revision, search, category])

  function refresh() {
    setState({ status: 'loading' })
    setRevision((current) => current + 1)
  }

  function changePage(next: number) {
    setState({ status: 'loading' })
    setPage(next)
  }

  return <div className="grid gap-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="break-words text-sm text-muted">{brand.name}</p>
        <h1>{copy.title}</h1>
      </div>
      <button className="studio-secondary" disabled={state.status !== 'ready'} onClick={refresh}>Refresh</button>
    </header>
    {section === 'media' && <MediaUpload client={client} brandId={brand.id} onUploaded={() => {
      if (page === 0) refresh()
      else changePage(0)
    }} />}
    {section==='media'&&<ResumableMedia key={brand.id} client={client} brandId={brand.id} onReady={refresh} />}
    {section==='queue'&&<RenderJobs key={brand.id} client={client} brandId={brand.id} />}
    {section==='media'&&<form className="studio-panel flex flex-wrap items-end gap-3" onSubmit={(event)=>{
      event.preventDefault()
      const fields=new FormData(event.currentTarget)
      const query=String(fields.get('search')??'').trim()
      if(query===search)refresh()
      else {changePage(0);setSearch(query)}
    }}>
      <label>Search media<input type="search" name="search" maxLength={100} defaultValue={search} /></label>
      <button className="studio-secondary">Search</button>
      <label>Category<select value={category} onChange={(event)=>{changePage(0);setCategory(event.target.value)}}>
        <option value="">All media</option><option value="video">Video</option><option value="audio">Audio</option><option value="image">Image</option>
      </select></label>
      <button type="button" className="studio-secondary" onClick={()=>setGrid((value)=>!value)}>{grid?'List view':'Grid view'}</button>
    </form>}
    <section className="studio-panel" aria-labelledby="catalog-heading"  aria-busy={state.status === 'loading'}>
      <h2 id="catalog-heading">{copy.heading}</h2>
      {state.status === 'loading' && <div role="status" className="mt-4">
        <p className="text-sm text-muted">Loading records…</p>
        <div aria-hidden="true" className="mt-3 h-8 max-w-sm rounded-control bg-raised motion-safe:animate-pulse" />
      </div>}
      {state.status === 'error' && <div className="mt-4 grid gap-3">
        <p role="alert">{state.message}</p><button className="studio-secondary w-fit" onClick={refresh}>Retry</button>
      </div>}
      {state.status === 'ready' && (state.catalog.rows.length
        ? <CatalogRows client={client} brandId={brand.id} catalog={state.catalog} refresh={refresh} grid={section==='media'&&grid} />
        : <p role="status" className="mt-4 text-sm text-muted">{page > 0 ? 'There are no records on this page.' : copy.empty}</p>)}
      {state.status === 'ready' && (page > 0 || state.catalog.rows.length > pageSize) && <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Record pages">
        <button className="studio-secondary" disabled={page === 0} onClick={() => changePage(page - 1)}>Previous</button>
        <span className="text-sm text-muted">Page {page + 1}</span>
        <button className="studio-secondary" disabled={state.catalog.rows.length <= pageSize} onClick={() => changePage(page + 1)}>Next</button>
      </nav>}
    </section>
  </div>
}
