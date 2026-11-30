import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describeError } from './data'

type Offer = { provider: string; model_key: string; price_id: string; credits: number; voice: string | null }

export function CreativeOffers({ client, brandId, projectId, studio, draftId, blocked }: {
  client: SupabaseClient; brandId: string; projectId: string; studio: 'image' | 'audio'; draftId: string | null; blocked: boolean
}) {
  const [offers, setOffers] = useState<Offer[] | null>(null)
  const [selected, setSelected] = useState('')
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const request = useRef<{ signature: string; id: string } | null>(null)
  const navigate = useNavigate()
  const offer = offers?.find((candidate) => candidate.price_id === selected)

  useEffect(() => {
    const controller = new AbortController()
    void client.rpc('cfa_creative_offers', { p_brand: brandId, p_studio: studio }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return
        if (error) setError('Could not load verified offers. Confirm the shared creative queue migration.')
        else setOffers(Array.isArray(data) ? data as Offer[] : [])
      })
    return () => controller.abort()
  }, [brandId, client, revision, studio])

  async function submit() {
    if (!draftId || !offer || !approved || blocked || busy) return
    const signature = JSON.stringify([draftId, offer.price_id, offer.credits])
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() }
    setError('')
    setBusy(true)
    try {
      const { error } = await client.rpc('cfa_submit_creative', {
        p_brand: brandId, p_project: projectId, p_draft: draftId, p_price: offer.price_id,
        p_expected_credits: offer.credits, p_request: request.current.id,
      })
      if (error) throw error
      navigate('/queue')
    } catch (failure) {
      const code = (failure as { code?: string } | null)?.code
      setError(code === 'P0001' ? 'The workspace does not have enough available credits.'
        : code === '22023' ? 'The offer changed, or the selected model has not been verified for this draft.'
          : describeError(failure))
    } finally { setBusy(false) }
  }

  return <section className="studio-panel grid gap-3">
    <h2>{studio === 'image' ? 'Image generation' : 'Voice generation'}</h2>
    {error && <p role="alert">{error}</p>}
    {!offers && !error && <p role="status" className="text-sm text-muted">Loading offers…</p>}
    {!offers && error && <button className="studio-secondary w-fit" onClick={() => {
      setError('')
      setRevision((value) => value + 1)
    }}>Retry</button>}
    {offers?.length === 0 && <p className="text-sm text-muted">No verified provider offers are available.</p>}
    {offers && offers.length > 0 && <>
      <label>Verified provider and price<select disabled={busy} value={selected} onChange={(event) => {
        setSelected(event.target.value)
        setApproved(false)
      }}><option value="">Select an offer</option>
        {offers.map((item) => <option key={item.price_id} value={item.price_id}>
          {item.provider} · {item.voice || item.model_key} · {item.credits} credits
        </option>)}
      </select></label>
      {blocked && <p className="text-sm text-muted">The configured provider uses text input only. Save a draft without a media reference to generate.</p>}
      {!blocked && !draftId && <p className="text-sm text-muted">Save the current draft before generation.</p>}
      {!blocked && draftId && offer && <label className="studio-option">
        <input type="checkbox" checked={approved} disabled={busy} onChange={(event) => setApproved(event.target.checked)} />
        Approve reserving {offer.credits} credits for this version.
      </label>}
      <button className="studio-primary" disabled={!draftId || !offer || !approved || busy || blocked}
        onClick={() => void submit()}>{busy ? 'Submitting…' : 'Approve and queue generation'}</button>
    </>}
  </section>
}
