import { createClient } from '@supabase/supabase-js'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checksum, detectMime, uploadLimit } from '../supabase/functions/media-upload/handler.ts'
import { mixTimeline } from './mix.ts'
import { tracks, type Clip } from '../src/features/production/timeline.ts'

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}
const client = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
})
const storage = client.storage.from('cfa-private-media')
const ext = new Map([['image/png','png'],['image/jpeg','jpg'],['image/webp','webp'],['audio/wav','wav'],['video/mp4','mp4']])

async function rpc<T>(name: string, args: object = {}) {
  const { data, error } = await client.rpc(name, args)
  if (error) throw new Error(`${name} failed (database code ${error.code})`)
  return data as T
}

function validate(clips: Clip[]) {
  if (!Array.isArray(clips) || clips.length > 24) throw new Error('Invalid render clip list')
  for (const clip of clips) {
    if (!clip || !Object.hasOwn(tracks, clip.track) || !['cut','fade'].includes(clip.transition) ||
        [clip.startMs, clip.sourceMs, clip.durationMs, clip.volume].some((v) => !Number.isSafeInteger(v) || v < 0) ||
        clip.durationMs < 100 || clip.volume > 100) throw new Error('Unsupported timeline clip')
  }
}

async function render(exportId: string) {
  const { data: record, error } = await client.from('exports')
    .select('id,brand_id,project_id,timeline_version_id,settings,status').eq('id', exportId)
    .eq('export_type', 'timeline_mp4').maybeSingle()
  if (error || !record) throw new Error('Timeline export is unavailable')
  if (record.status === 'verified') return
  if (record.status !== 'processing') throw new Error('Claim the export before rendering')
  const { data: saved, error: missing } = await client.from('timeline_versions').select('tracks,raw_master_version_id')
    .eq('id', record.timeline_version_id).eq('brand_id', record.brand_id).eq('project_id', record.project_id).single()
  if (missing || !saved.raw_master_version_id) throw new Error('Saved timeline is unavailable')
  const clips = saved.tracks as Clip[]
  validate(clips)

  const { data: prior, error: metadataError } = await client.from('asset_versions').select('id,verified_at')
    .eq('id', exportId).eq('brand_id', record.brand_id).maybeSingle()
  if (metadataError) throw new Error('Could not check prior render')
  if (prior?.verified_at) {
    await rpc('cfa_finish_timeline_render', { p_export: exportId, p_output: prior.id })
    return
  }

  const cwd = await mkdtemp(join(tmpdir(), 'cfa-render-'))
  try {
    const ids = [...new Set([saved.raw_master_version_id, ...clips.flatMap((clip) => clip.assetVersionId ? [clip.assetVersionId] : [])])]
    const sources = new Map<string, { file: string; image: boolean }>()
    for (const [index, id] of ids.entries()) {
      const { data: version, error } = await client.from('asset_versions')
        .select('mime_type,size_bytes,storage_path,checksum,media_assets!inner(archived_at)')
        .eq('id', id).eq('brand_id', record.brand_id).not('verified_at', 'is', null)
        .is('media_assets.archived_at', null).single()
      if (error || !version || !ext.has(version.mime_type) || !version.checksum ||
          !version.size_bytes || version.size_bytes > uploadLimit) throw new Error('Source media is unavailable or unsupported')
      const body = await storage.download(version.storage_path)
      if (body.error || !body.data || body.data.size !== version.size_bytes) throw new Error('Could not verify stored source size')
      const bytes = new Uint8Array(await body.data.arrayBuffer())
      if (detectMime(bytes) !== version.mime_type || await checksum(bytes) !== version.checksum) {
        throw new Error('Stored source failed integrity verification')
      }
      if (index === 0 && version.mime_type !== 'video/mp4') throw new Error('Master must be MP4')
      const file = index === 0 ? 'master.mp4' : `input-${index}.${ext.get(version.mime_type)}`
      await writeFile(join(cwd, file), bytes)
      sources.set(id, { file, image: version.mime_type.startsWith('image/') })
    }
    if (clips.some((clip) => clip.text !== null && clip.text !== undefined)) {
      const language = String(record.settings.language ?? '').split('-')[0].toUpperCase()
      const font = /^[A-Z]{2,3}$/.test(language) ? process.env['CFA_RENDER_FONT_' + language] : undefined
      await copyFile(font ?? required('CFA_RENDER_FONT'), join(cwd, 'render-font.ttf'))
    }
    await mixTimeline(cwd, clips, sources)
    const bytes = await readFile(join(cwd, 'output.mp4'))
    if (bytes.length > uploadLimit || detectMime(bytes) !== 'video/mp4') throw new Error('Rendered artifact failed validation')
    const digest = await checksum(bytes)
    const media = {
      p_actor: record.settings.requestedBy, p_brand_id: record.brand_id, p_asset_id: null, p_version_id: exportId,
      p_name: 'Timeline ' + exportId + '.mp4', p_category: 'video', p_mime_type: 'video/mp4',
      p_size: bytes.length, p_checksum: digest,
    }
    const version = await rpc<{ path: string; verified: boolean }>('cfa_ingest_media', { ...media, p_finalize: false })
    if (!version.verified) {
      const { error: uploadError } = await storage.upload(version.path, bytes, { contentType: 'video/mp4', upsert: false })
      if (uploadError) {
        const existing = await storage.download(version.path)
        if (existing.error || !existing.data || existing.data.size !== bytes.length ||
            await checksum(new Uint8Array(await existing.data.arrayBuffer())) !== digest) throw new Error('Private storage write failed')
      }
      await rpc('cfa_ingest_media', { ...media, p_finalize: true })
    }
    await rpc('cfa_finish_timeline_render', { p_export: exportId, p_output: exportId })
    console.log(`Export ${exportId} verified in private storage.`)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

const [action, id] = process.argv.slice(2)
try {
  if (action === 'claim') {
    const job = await rpc<string | null>('cfa_claim_timeline_render')
    if (job) {
      console.log(`Claimed export ${job}.`)
      await render(job)
    } else console.log('No queued timeline exports.')
  } else if (action === 'resume' && id) await render(id)
  else if (action === 'fail' && id) await rpc('cfa_finish_timeline_render', { p_export: id, p_output: null })
  else throw new Error('Use claim, resume EXPORT_UUID, or fail EXPORT_UUID')
} catch (failure) {
  // execFile errors may contain FFmpeg diagnostics and user-derived details; do not expose them to callers.
  console.error(failure instanceof Error && !('cmd' in failure) ? failure.message : 'Renderer failed. Review the claimed export before resuming.')
  process.exitCode = 1
}
