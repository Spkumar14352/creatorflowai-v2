import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MediaUpload } from './MediaUpload'
import { loadVersions, requestMediaDownload, versionsPerPage, type MediaVersion } from './media'

const sizeFormat = new Intl.NumberFormat()
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

type VersionsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; versions: MediaVersion[] }

export function MediaVersions({ client, brandId, assetId }: {
  client: SupabaseClient
  brandId: string
  assetId: string
}) {
  const [state, setState] = useState<VersionsState>({ status: 'loading' })
  const [page, setPage] = useState(0)
  const [retry, setRetry] = useState(0)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [error, setError] = useState('')
  const pendingDownload = useRef<AbortController | null>(null)

  useEffect(() => () => pendingDownload.current?.abort(), [])

  useEffect(() => {
    const request = new AbortController()
    void loadVersions(client, brandId, assetId, page, request.signal).then((versions) => {
      if (!request.signal.aborted) setState({ status: 'ready', versions })
    }, () => {
      if (!request.signal.aborted) setState({ status: 'error' })
    })
    return () => request.abort()
  }, [client, brandId, assetId, page, retry])

  async function download(versionId: string) {
    setError('')
    setDownloading(versionId)
    const request = new AbortController()
    pendingDownload.current = request
    try {
      const url = await requestMediaDownload(client, brandId, assetId, versionId, request.signal)
      if (!request.signal.aborted) window.location.assign(url)
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not download this version.')
    } finally {
      pendingDownload.current = null
      if (!request.signal.aborted) setDownloading(null)
    }
  }

  function selectPage(next: number) {
    setError('')
    setState({ status: 'loading' })
    setPage(next)
  }

  function refreshVersions() {
    setPage(0)
    setState({ status: 'loading' })
    setRetry((current) => current + 1)
  }

  if (state.status === 'loading') return <p role="status" className="mt-3 text-sm text-muted">Loading versions…</p>
  if (state.status === 'error') return <div className="mt-3 grid gap-2">
    <p role="alert">Could not load asset versions.</p>
    <button className="studio-secondary w-fit" onClick={() => {
      setState({ status: 'loading' })
      setRetry((current) => current + 1)
    }}>Retry</button>
  </div>
  return <div className="mt-4 border-t border-line">
    {state.versions.length === 0 && <p className="pt-3 text-sm text-muted">No versions on this page.</p>}
    <ul className="divide-y divide-line">
      {state.versions.slice(0, versionsPerPage).map((version) => <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Version {version.version_no}</p>
          <p className="break-words text-sm text-muted">
            {version.mime_type}
            {version.size_bytes !== null && ` · ${sizeFormat.format(version.size_bytes)} bytes`}
            {' · '}<time dateTime={version.created_at}>{dateFormat.format(new Date(version.created_at))}</time>
          </p>
        </div>
        {version.verified_at ? <div className="flex flex-wrap gap-2"><button className="studio-secondary" disabled={downloading !== null}
          aria-label={`Download version ${version.version_no}`} onClick={() => void download(version.id)}>
          {downloading === version.id ? 'Authorizing…' : 'Download'}
        </button><Link className="studio-secondary" to={`/approvals?asset=${encodeURIComponent(version.id)}`}>Submit version for review</Link>
        </div> : <p className="text-sm text-muted">Awaiting verification</p>}
      </li>)}
    </ul>
    {error && <p role="alert" className="my-2">{error}</p>}
    <MediaUpload client={client} brandId={brandId} assetId={assetId} onUploaded={refreshVersions} />
    {(page > 0 || state.versions.length > versionsPerPage) && <nav aria-label="Version pages" className="flex flex-wrap items-center gap-3 py-2">
      <button className="studio-secondary" disabled={page === 0 || downloading !== null} onClick={() => selectPage(page - 1)}>Previous</button>
      <span className="text-sm text-muted">Page {page + 1}</span>
      <button className="studio-secondary" disabled={state.versions.length <= versionsPerPage || downloading !== null} onClick={() => selectPage(page + 1)}>Next</button>
    </nav>}
  </div>
}
