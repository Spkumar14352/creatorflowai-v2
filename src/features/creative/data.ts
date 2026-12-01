import type { SupabaseClient } from '@supabase/supabase-js'
import { requestMediaDownload } from '../production/media'

export const studioTitles = {
  image: 'Image Studio', thumbnail: 'Thumbnail Studio', carousel: 'Carousel Studio', audio: 'Voiceover & Audio Studio',
}
export type StudioKind = keyof typeof studioTitles
export type DesignStyle = { foreground: string; background: string; fontSize: number; imagePosition: number; imageScale: number }
export type Slide = { id: string; headline: string; body: string; imageId: string } & Partial<DesignStyle>
export type Draft = {
  title: string; prompt: string; language: string; narration: string; referenceId: string
  preset: string; slides: Slide[]; style: string; voice: string; speed: number
} & DesignStyle
export type BrandIdentity = {
  name: string; tagline: string; primary: string; secondary: string; background: string; accent: string
  heading: string; body: string; regional: string; assets: Record<string, string>
}
export type BrandVersion = {
  id: string; version_no: number; identity: BrandIdentity
  voice_guidelines: { voice?: string; audience?: string; narration?: string }
  publishing_defaults: { notes?: string }
}
export type DraftVersion = { id: string; version_no: number; configuration: Partial<Draft>; brand_version_id: string | null }
export type Source = { id: string; asset_id: string; mime_type: string; size_bytes: number | null; version_no: number; media_assets: { name: string } }
export const blankIdentity = (name: string): BrandIdentity => ({
  name, tagline: '', primary: '#6543D9', secondary: '#1B202C', background: '#151923', accent: '#A99AFB',
  heading: 'Manrope', body: 'Inter', regional: 'System', assets: {},
})
export const newSlide = (): Slide => ({ id: crypto.randomUUID(), headline: '', body: '', imageId: '' })
export const blankDraft = (title: string): Draft => ({
  title, prompt: '', language: 'en', narration: '', referenceId: '', preset: 'square', slides: [],
  style: '', voice: '', speed: 1, foreground: '#FFFFFF', background: '#151923',
  fontSize: 80, imagePosition: 72, imageScale: 100,
})

export function describeError(failure: unknown) {
  const code = (failure as { code?: string } | null)?.code
  if (code === '42501') return 'Your role does not allow this action.'
  if (code === '40001') return 'A newer version exists. Keep a copy of your edits and reload before saving again.'
  if (code === '22023') return 'Check the required fields and that referenced media is verified for this brand.'
  return failure instanceof Error ? failure.message : 'Could not complete the request. Check the migration and try again.'
}

export async function getSources(client: SupabaseClient, brandId: string, signal: AbortSignal) {
  const { data, error } = await client.from('asset_versions').select('id,asset_id,mime_type,size_bytes,version_no,media_assets!inner(name)')
    .eq('brand_id', brandId).is('media_assets.archived_at', null).not('verified_at', 'is', null)
    .order('created_at', { ascending: false }).order('id').limit(100).abortSignal(signal)
    .overrideTypes<Source[], { merge: false }>()
  if (error) throw new Error('Could not load verified media.')
  return data
}

export async function getBrandVersions(client: SupabaseClient, brandId: string, signal: AbortSignal) {
  const { data, error } = await client.from('brand_versions').select('id,version_no,identity,voice_guidelines,publishing_defaults')
    .eq('brand_id', brandId).order('version_no', { ascending: false }).limit(50).abortSignal(signal)
    .overrideTypes<BrandVersion[], { merge: false }>()
  if (error) throw new Error('Could not load Brand Kit versions. Check the staging schema.')
  return data
}

export async function getDrafts(client: SupabaseClient, brandId: string, projectId: string, kind: StudioKind, signal: AbortSignal, pinned = '') {
  const { data, error } = await client.from('studio_drafts').select('id,version_no,configuration,brand_version_id')
    .eq('brand_id', brandId).eq('project_id', projectId).eq('studio', kind)
    .order('version_no', { ascending: false }).limit(50).abortSignal(signal)
    .overrideTypes<DraftVersion[], { merge: false }>()
  if (error) throw new Error('Could not load creative drafts. Check the staging migration.')
  if (pinned && !data.some((item) => item.id === pinned)) {
    const exact = await client.from('studio_drafts').select('id,version_no,configuration,brand_version_id')
      .eq('brand_id', brandId).eq('project_id', projectId).eq('studio', kind).eq('id', pinned)
      .abortSignal(signal).maybeSingle().overrideTypes<DraftVersion, { merge: false }>()
    if (exact.error || !exact.data) throw new Error('The exact creative version is unavailable.')
    data.push(exact.data)
  }
  return data
}

export async function getPrivateMedia(client: SupabaseClient, brandId: string, source: Source, signal: AbortSignal) {
  const url = await requestMediaDownload(client, brandId, source.asset_id, source.id, signal)
  const response = await fetch(url, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Could not read this private media version.')
  return response.blob()
}
