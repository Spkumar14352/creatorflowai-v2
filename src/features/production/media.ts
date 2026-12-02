import type { SupabaseClient } from '@supabase/supabase-js'

export const versionsPerPage = 20

export type MediaVersion = {
  id: string
  version_no: number
  mime_type: string
  size_bytes: number | null
  created_at: string
  verified_at: string | null
  metadata?: {verification?:string; streams?:{codec_type:string; width?:number;height?:number;codec_name?:string}[]
    format?:{duration?:string}; derived?:{poster?:unknown;proxy?:unknown}; waveform?:number[]}
}

export async function loadVersions(client: SupabaseClient, brandId: string, assetId: string,
  page: number, signal: AbortSignal) {
  const offset = page * versionsPerPage
  const { data, error } = await client.from('asset_versions')
    .select('id,version_no,mime_type,size_bytes,created_at,verified_at,metadata')
    .eq('brand_id', brandId).eq('asset_id', assetId)
    .order('version_no', { ascending: false }).range(offset, offset + versionsPerPage)
    .abortSignal(signal).overrideTypes<MediaVersion[], { merge: false }>()
  if (error) throw new Error('Could not load asset versions. Please retry.')
  return data
}

export async function requestMediaDownload(client: SupabaseClient, brandId: string, assetId: string, versionId: string, signal: AbortSignal, mode?:'preview'|'proxy'|'poster') {
  const { data, error } = await client.functions.invoke<{ url: string }>('media-download', {
    body: { brandId, assetId, versionId, ...(mode&&{mode}) },
    signal,
  })
  if (error || !data?.url) throw new Error('Could not authorize the download. Check your access and try again.')
  return data.url
}
