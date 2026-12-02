import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { YoutubeMetadata } from '../publishing/metadata'
import { requestMediaDownload } from '../production/media'

export const checks = {
  quality: 'Visual and audio quality',
  language: 'Subtitles and language',
  brand: 'Branding and framing',
  metadata: 'Content and metadata accuracy',
  rights: 'Rights and licensing evidence reviewed where available',
  exactVersion: 'I reviewed this exact artifact version',
}

export type Decision = { id: string; created_at: string; reviewer_id: string | null; decision: string; feedback: string | null; review_checks: Record<string, boolean> }
export type Artifact = { id: string; asset_id: string; version_no: number; mime_type: string; size_bytes: number | null }
export type Review = {
  id: string; export_id: string; created_at: string; assigned_reviewer_id: string | null; predecessor_id: string | null
  file_checksum: string | null; asset_versions: Artifact | null
  exports: { project_id: string; export_type: string } | null
  reviewed_metadata: { submitted?: { title: string; description: string; licensing: string; youtube?: YoutubeMetadata } }
  review_decisions: Decision[]
}
export type Comment = { id: string; author_id: string | null; body: string; timestamp_ms: number | null; created_at: string }
export type Reviewer = { id: string; display_name: string; role: string }
export type ReviewExport = { id: string; project_id: string; export_type: string; created_at: string }

export function orderedDecisions(review: Review) {
  return [...review.review_decisions].sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
}

export function decisionState(review: Review) {
  return orderedDecisions(review)[0]?.decision ?? (review.file_checksum ? 'pending' : 'legacy')
}

export function timeLabel(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export async function loadReviews(client: SupabaseClient, brand: string, signal: AbortSignal) {
  const [requests, exports, reviewers] = await Promise.all([
    client.from('review_requests').select(
      'id,export_id,created_at,assigned_reviewer_id,predecessor_id,file_checksum,reviewed_metadata,asset_versions(id,asset_id,version_no,mime_type,size_bytes),exports(project_id,export_type),review_decisions(id,created_at,reviewer_id,decision,feedback,review_checks)',
    ).eq('brand_id',brand).order('created_at',{ascending:false}).order('id').limit(100).abortSignal(signal)
      .overrideTypes<Review[],{merge:false}>(),
    client.from('exports').select('id,project_id,created_at,export_type').eq('brand_id',brand)
      .eq('status','verified').not('verified_at','is',null).not('output_version_id','is',null)
      .order('created_at',{ascending:false}).order('id').limit(100).abortSignal(signal).overrideTypes<ReviewExport[],{merge:false}>(),
    client.rpc('cfa_reviewers',{p_brand:brand}).abortSignal(signal),
  ])
  if (requests.error || exports.error || reviewers.error) throw new Error('Could not load the Approval Center. Check the migration and retry.')
  return { reviews: requests.data, exports: exports.data, reviewers: Array.isArray(reviewers.data) ? reviewers.data as Reviewer[] : [] }
}

export async function verifiedPreview(client: SupabaseClient, brand: string, item: Review, signal: AbortSignal) {
  return verifiedArtifactBlob(client,brand,item.asset_versions,item.file_checksum,signal)
}

export async function verifiedArtifactBlob(client:SupabaseClient,brand:string,artifact:Artifact|null,checksum:string|null,signal:AbortSignal) {
  if (!artifact || !checksum || !artifact.size_bytes || artifact.size_bytes>8*1024*1024) {
    throw new Error('This version cannot be verified for preview.')
  }
  const url = await requestMediaDownload(client, brand, artifact.asset_id, artifact.id, signal)
  const response = await fetch(url,{ signal,cache:'no-store' })
  if (!response.ok) throw new Error('Could not load the private artifact.')
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength !== artifact.size_bytes) throw new Error('The file size differs from the review snapshot.')
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    (byte)=>byte.toString(16).padStart(2,'0')).join('')
  if (hash !== checksum) throw new Error('The checksum differs from the review snapshot.')
  return new Blob([bytes],{type:artifact.mime_type})
}


export async function verifiedVideoStream(client:SupabaseClient,brand:string,artifact:Artifact,checksum:string,signal:AbortSignal) {
  const expected=artifact.size_bytes
  if(artifact.mime_type!=='video/mp4'||!expected||expected>67108864||!/^[a-f0-9]{64}$/.test(checksum))
    throw new Error('Streaming verification is unavailable for this version.')
  const signed=await requestMediaDownload(client,brand,artifact.asset_id,artifact.id,signal)
  const response=await fetch(signed,{signal,cache:'no-store',redirect:'error'})
  const reader=response.body?.getReader()
  if(!response.ok||!reader)throw new Error('Could not stream the private artifact.')
  const hash=sha256.create()
  let length=0
  try {
    for(;;){
      const item=await reader.read()
      if(item.done)break
      length+=item.value.length
      if(length>expected)throw new Error('The file size differs from the review snapshot.')
      hash.update(item.value)
    }
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
  if(length!==expected||bytesToHex(hash.digest())!==checksum)throw new Error('The file differs from the review snapshot.')
  return requestMediaDownload(client,brand,artifact.asset_id,artifact.id,signal,'preview')
}
