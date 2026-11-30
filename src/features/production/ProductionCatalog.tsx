import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MediaUpload } from './MediaUpload'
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

function CatalogRows({ client, brandId, catalog }: { client: SupabaseClient; brandId: string; catalog: Catalog }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  return <ul className="divide-y divide-line">
    {catalog.rows.slice(0, pageSize).map((row) => {
      const title = 'name' in row ? row.name : humanize('job_type' in row ? row.job_type : row.export_type)
      const detail = 'category' in row ? humanize(row.category) : humanize(row.status)
      return <li key={row.id} className="py-4">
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
            {'name' in row && <button className="studio-secondary" aria-expanded={expanded === row.id}
              aria-label={`Versions for ${row.name}`} onClick={() => setExpanded(expanded === row.id ? null : row.id)}>Versions</button>}
          </div>
        </div>
        {expanded === row.id && <MediaVersions client={client} brandId={brandId} assetId={row.id} />}
      </li>
    })}
  </ul>
}

export function ProductionCatalog({ client, brand, section }: {
  client: SupabaseClient
  brand: { id: string; name: string }
  section: ProductionSection
}) {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const copy = productionSections[section]

  useEffect(() => {
    const request = new AbortController()
    void loadCatalog(client, section, brand.id, page, request.signal).then((catalog) => {
      if (!request.signal.aborted) setState({ status: 'ready', catalog })
    }, (error: unknown) => {
      if (!request.signal.aborted) setState({
        status: 'error', message: error instanceof Error ? error.message : 'Could not load these records.',
      })
    })
    return () => request.abort()
  }, [client, section, brand.id, page, revision])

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
    <section className="studio-panel" aria-labelledby="catalog-heading" aria-busy={state.status === 'loading'}>
      <h2 id="catalog-heading">{copy.heading}</h2>
      {state.status === 'loading' && <div role="status" className="mt-4">
        <p className="text-sm text-muted">Loading records…</p>
        <div aria-hidden="true" className="mt-3 h-8 max-w-sm rounded-control bg-raised motion-safe:animate-pulse" />
      </div>}
      {state.status === 'error' && <div className="mt-4 grid gap-3">
        <p role="alert">{state.message}</p><button className="studio-secondary w-fit" onClick={refresh}>Retry</button>
      </div>}
      {state.status === 'ready' && (state.catalog.rows.length
        ? <CatalogRows client={client} brandId={brand.id} catalog={state.catalog} />
        : <p role="status" className="mt-4 text-sm text-muted">{page > 0 ? 'There are no records on this page.' : copy.empty}</p>)}
      {state.status === 'ready' && (page > 0 || state.catalog.rows.length > pageSize) && <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Record pages">
        <button className="studio-secondary" disabled={page === 0} onClick={() => changePage(page - 1)}>Previous</button>
        <span className="text-sm text-muted">Page {page + 1}</span>
        <button className="studio-secondary" disabled={state.catalog.rows.length <= pageSize} onClick={() => changePage(page + 1)}>Next</button>
      </nav>}
    </section>
  </div>
}
