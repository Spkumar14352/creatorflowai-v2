import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getPrivateMedia, type Source } from './data'

export function MediaPicker({ value, choices, onChange }: {
  value: string; choices: Source[]; onChange: (value: string) => void
}) {
  return <select value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">No media selected</option>
    {value && !choices.some((choice) => choice.id === value) && <option value={value}>Previously saved version</option>}
    {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.media_assets.name} · v{choice.version_no}</option>)}
  </select>
}

function AudioWaveform({ blob }: { blob: Blob }) {
  const [peaks, setPeaks] = useState<number[]>([])
  const [error, setError] = useState(false)
  useEffect(() => {
    const context = new AudioContext()
    let active = true
    void blob.arrayBuffer().then((buffer) => context.decodeAudioData(buffer)).then((audio) => {
      if (!active) return
      const values = audio.getChannelData(0)
      const count = Math.min(80, values.length)
      const width = Math.max(1, Math.floor(values.length / count))
      setPeaks(Array.from({ length: count }, (_, index) => {
        let peak = 0
        for (let cursor = index * width; cursor < (index + 1) * width; cursor += 1) {
          peak = Math.max(peak, Math.abs(values[cursor]))
        }
        return peak
      }))
    }, () => { if (active) setError(true) })
    return () => { active = false; void context.close().catch(() => undefined) }
  }, [blob])
  if (error) return <p className="text-sm text-muted">This audio could not be decoded for waveform display.</p>
  return <div aria-label="Audio waveform" role="img" className="flex h-14 items-center gap-px">
    {peaks.map((peak, index) => <span key={index} className="flex-1 rounded-control bg-accent"
      style={{ height: `${Math.max(2, peak * 100)}%` }} />)}
  </div>
}

export function PrivatePreview({ client, brandId, source, onDuration }: {
  client: SupabaseClient; brandId: string; source: Source; onDuration?: (duration: number) => void
}) {
  const [artifact, setArtifact] = useState<{ url: string; blob: Blob } | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    if (attempt === 0) return
    const controller = new AbortController()
    let temporary: string | undefined
    void getPrivateMedia(client, brandId, source, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      temporary = URL.createObjectURL(blob)
      setArtifact({ url: temporary, blob })
    }, (failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not open preview.')
    })
    return () => { controller.abort(); if (temporary) URL.revokeObjectURL(temporary) }
  }, [attempt, brandId, client, source])

  function load() {
    setArtifact(null)
    setError('')
    setAttempt((current) => current + 1)
  }

  return <div className="grid gap-3">
    {!artifact && <button className="studio-secondary w-fit" disabled={attempt > 0 && !error} onClick={load}>
      {error ? 'Retry preview' : attempt > 0 ? 'Loading preview…' : 'Open private preview'}
    </button>}
    {error && <p role="alert">{error}</p>}
    {artifact && (source.mime_type.startsWith('audio/') ? <>
      <audio className="w-full max-w-xl" controls src={artifact.url} onLoadedMetadata={(event) => {
        const duration = event.currentTarget.duration
        if (Number.isFinite(duration)) onDuration?.(Math.floor(duration * 1000))
      }} />
      <AudioWaveform blob={artifact.blob} />
    </> : <>
      <label>Preview zoom<input type="range" min={1} max={3} step={0.25} value={zoom}
        onChange={(event) => setZoom(Number(event.target.value))} /></label>
      <div className="max-h-96 overflow-auto rounded-card"><img className="max-w-none" style={{ width: `${zoom * 100}%` }}
        alt={source.media_assets.name} src={artifact.url} /></div>
    </>)}
    {artifact && <a className="studio-link" href={artifact.url} download={source.media_assets.name}>Download source</a>}
  </div>
}
