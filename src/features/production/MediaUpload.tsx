import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js'

const maxBytes = 8 * 1024 * 1024

export function MediaUpload({ client, brandId, assetId, onUploaded }: {
  client: SupabaseClient
  brandId: string
  assetId?: string
  onUploaded: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const versionId = useRef<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file || busy) return
    setError('')
    setMessage('')
    if (file.size === 0 || file.size > maxBytes) {
      setError('Choose a non-empty file no larger than 8 MiB.')
      return
    }
    versionId.current ??= crypto.randomUUID()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)

    try {
      const body = new FormData()
      body.set('brandId', brandId)
      if (assetId) body.set('assetId', assetId)
      body.set('versionId', versionId.current)
      body.set('file', file)
      const { data, error } = await client.functions.invoke<{ versionId: string }>('media-upload', {
        body, signal: controller.signal,
      })
      if (error) throw error
      if (data?.versionId !== versionId.current) throw new Error('The upload was not confirmed.')
      if (controller.signal.aborted) return
      setMessage('Upload saved.')
      setFile(null)
      versionId.current = null
      if (input.current) input.current.value = ''
      onUploaded()
    } catch (failure) {
      let message = 'Could not confirm the upload. Retry with the same file.'
      if (failure instanceof FunctionsHttpError) {
        try {
          const details = await failure.context.json()
          if (typeof details.error === 'string') message = details.error
        } catch {
          // Keep the retry message when the gateway did not return a function response.
        }
      }
      if (!controller.signal.aborted) setError(message)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <details className={assetId ? 'mt-4 border-t border-line pt-3' : 'studio-panel'}>
    <summary className="cursor-pointer font-semibold">{assetId ? 'Upload new version' : 'Upload media'}</summary>
    <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={submit}>
      <label className="min-w-0">
        Media file
        <input ref={input} type="file" required disabled={busy}
          accept=".jpeg,.jpg,.png,.webp,.mp4,.wav" onChange={(event) => {
            setFile(event.target.files?.[0] ?? null)
            versionId.current = null
            setError('')
            setMessage('')
          }} />
      </label>
      <button className="studio-primary" disabled={!file || busy}>{busy ? 'Uploading…' : 'Upload'}</button>
    </form>
    <p className="mt-2 text-sm text-muted">JPEG, PNG, WebP, MP4 or WAV. Up to 8 MiB.</p>
    {error && <p className="mt-2 text-sm" role="alert">{error}</p>}
    {message && <p className="mt-2 text-sm" role="status">{message}</p>}
  </details>
}
