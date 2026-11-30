import { useEffect, useState, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MediaUpload } from '../production/MediaUpload'
import { blankIdentity, describeError, getBrandVersions, getSources, type BrandVersion, type Source } from './data'
import { MediaPicker, PrivatePreview } from './shared'

const palette = { primary: 'Primary', secondary: 'Secondary', background: 'Background', accent: 'Accent' } as const
const fonts = ['Manrope', 'Inter', 'Noto Sans Telugu', 'Noto Sans Devanagari', 'System']
const assets = { logo: 'Logo', intro: 'Intro video', outro: 'Outro video', watermark: 'Watermark' } as const

export function BrandKit({ client, brand, onBrandChange }: {
  client: SupabaseClient
  brand: { id: string; name: string; workspace_id: string }
  onBrandChange: (id: string) => void
}) {
  const [versions, setVersions] = useState<BrandVersion[] | null>(null)
  const [sources, setSources] = useState<Source[]>([])
  const [identity, setIdentity] = useState(() => blankIdentity(brand.name))
  const [voice, setVoice] = useState<BrandVersion['voice_guidelines']>({})
  const [publishing, setPublishing] = useState('')
  const [selected, setSelected] = useState('')
  const [revision, setRevision] = useState(0)
  const [mediaRevision, setMediaRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const latest = versions?.[0]
  const historical = Boolean(selected && selected !== latest?.id)

  useEffect(() => {
    const controller = new AbortController()
    void getBrandVersions(client, brand.id, controller.signal).then((rows) => {
      if (controller.signal.aborted) return
      const current = rows[0]
      setVersions(rows)
      setSelected(current?.id ?? '')
      setIdentity({ ...blankIdentity(brand.name), ...(current?.identity ?? {}) })
      setVoice(current?.voice_guidelines ?? {})
      setPublishing(current?.publishing_defaults.notes ?? '')
    }, (failure) => { if (!controller.signal.aborted) setError(describeError(failure)) })
    return () => controller.abort()
  }, [brand.id, brand.name, client, revision])

  useEffect(() => {
    const controller = new AbortController()
    void getSources(client, brand.id, controller.signal).then((rows) => {
      if (!controller.signal.aborted) setSources(rows)
    }, (failure) => { if (!controller.signal.aborted) setError(describeError(failure)) })
    return () => controller.abort()
  }, [brand.id, client, mediaRevision])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { error } = await client.rpc('cfa_save_brand_kit', {
        p_brand: brand.id, p_base: latest?.id ?? null, p_identity: identity, p_voice: voice, p_publishing: { notes: publishing },
      })
      if (error) throw error
      setRevision((value) => value + 1)
      setMessage('Brand Kit saved as a version.')
    } catch (failure) { setError(describeError(failure)) }
    finally { setBusy(false) }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name')
    setBusy(true)
    setError('')
    try {
      const { data, error } = await client.rpc('cfa_create_brand', { p_workspace: brand.workspace_id, p_name: name })
      if (error) throw error
      onBrandChange(String(data))
    } catch (failure) { setError(describeError(failure)) }
    finally { setBusy(false) }
  }

  async function createTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { error } = await client.rpc('cfa_create_brand_template', {
        p_brand: brand.id, p_version: selected, p_name: fields.get('templateName'), p_type: fields.get('templateType'),
      })
      if (error) throw error
      setMessage('Template created from the selected Brand Kit version.')
      form.reset()
    } catch (failure) { setError(describeError(failure)) }
    finally { setBusy(false) }
  }

  const logo = sources.find((source) => source.id === identity.assets?.logo)
  return <div className="grid gap-5">
    <header><h1>Brand Kit</h1><p className="mt-2 text-sm text-muted">{brand.name}</p></header>
    {error && <p className="studio-panel" role="alert">{error}</p>}
    {message && <p className="text-sm text-accent" role="status">{message}</p>}
    {!versions && <section className="studio-panel">{error
      ? <button className="studio-secondary" onClick={() => { setError(''); setRevision((value) => value + 1); setMediaRevision((value) => value + 1) }}>Retry</button>
      : <p role="status">Loading Brand Kit…</p>}</section>}
    {versions && <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form className="studio-panel grid gap-5" onSubmit={save}>
        <h2>Brand identity</h2>
        {versions.length > 0 && <label>Brand version<select value={selected} disabled={busy} onChange={(event) => {
          const version = versions.find((item) => item.id === event.target.value)
          if (!version) return
          setSelected(version.id)
          setIdentity({ ...blankIdentity(brand.name), ...version.identity })
          setVoice(version.voice_guidelines)
          setPublishing(version.publishing_defaults.notes ?? '')
        }}>{versions.map((version) => <option key={version.id} value={version.id}>Version {version.version_no}</option>)}</select></label>}
        <fieldset disabled={busy || historical} className="grid gap-4 sm:grid-cols-2">
          <label>Brand name<input required maxLength={100} value={identity.name} onChange={(e) => setIdentity({ ...identity, name: e.target.value })} /></label>
          <label>Tagline<input maxLength={180} value={identity.tagline} onChange={(e) => setIdentity({ ...identity, tagline: e.target.value })} /></label>
          {Object.entries(palette).map(([key, label]) => <label key={key}>{label}<input type="color"
            value={identity[key as keyof typeof palette]} onChange={(e) => setIdentity({ ...identity, [key]: e.target.value })} /></label>)}
          {(['heading', 'body', 'regional'] as const).map((key) => <label className="capitalize" key={key}>{key} font
            <select value={identity[key]} onChange={(e) => setIdentity({ ...identity, [key]: e.target.value })}>
              {fonts.map((font) => <option key={font}>{font}</option>)}
            </select></label>)}
          {Object.entries(assets).map(([purpose, label]) => <label key={purpose}>{label}
            <MediaPicker value={identity.assets?.[purpose] ?? ''} choices={sources.filter((source) =>
              source.mime_type.startsWith(purpose === 'intro' || purpose === 'outro' ? 'video/' : 'image/'))}
              onChange={(id) => {
                const next = { ...identity.assets }
                if (id) next[purpose] = id
                else delete next[purpose]
                setIdentity({ ...identity, assets: next })
              }} />
          </label>)}
          {(['voice', 'audience', 'narration'] as const).map((key) => <label className="capitalize" key={key}>{key}
            <textarea rows={2} maxLength={1000} value={voice[key] ?? ''} onChange={(e) => setVoice({ ...voice, [key]: e.target.value })} />
          </label>)}
          <label>Publishing defaults<textarea rows={2} maxLength={1000} value={publishing} onChange={(e) => setPublishing(e.target.value)} /></label>
        </fieldset>
        {historical ? <p className="text-sm text-muted">Historical version · read-only</p>
          : <button className="studio-primary w-fit" disabled={busy}>{busy ? 'Saving…' : 'Save Brand Kit'}</button>}
      </form>
      <div className="grid gap-4">
        <section className="studio-panel grid gap-3">
          <h2>Identity preview</h2>
          <div className="break-words rounded-card p-5" style={{
            backgroundColor: identity.background, color: identity.accent,
            fontFamily: `"${identity.heading} Variable", "${identity.regional}", sans-serif`,
          }}>
            <p className="text-xl font-bold">{identity.name}</p><p className="mt-2">{identity.tagline}</p>
          </div>
          <div className="flex gap-2">{Object.entries(palette).map(([key, label]) => <span className="size-7 rounded-control border border-line"
            title={label} key={key} style={{ backgroundColor: identity[key as keyof typeof palette] }} />)}</div>
          {logo && <PrivatePreview key={logo.id} client={client} brandId={brand.id} source={logo} />}
        </section>
        <MediaUpload client={client} brandId={brand.id} onUploaded={() => setMediaRevision((value) => value + 1)} />
        {selected && <form className="studio-panel grid gap-3" onSubmit={createTemplate}>
          <h2>Reusable template</h2>
          <label>Template name<input name="templateName" required maxLength={100} /></label>
          <label>Studio<select name="templateType"><option value="thumbnail">Thumbnail</option><option value="carousel">Carousel</option></select></label>
          <button className="studio-secondary w-fit" disabled={busy}>Create template</button>
        </form>}
        <form className="studio-panel grid gap-3" onSubmit={create}>
          <h2>Create independent brand</h2>
          <label>New brand name<input name="name" required maxLength={100} /></label>
          <button className="studio-secondary w-fit" disabled={busy}>Create brand</button>
        </form>
      </div>
    </div>}
  </div>
}
