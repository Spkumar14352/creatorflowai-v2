import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaDuration, validateImage } from './mix.ts'
import { createClient } from '@supabase/supabase-js'
import { createReplicate, isModelVersion, outputUrl } from './replicate.ts'
import { checksum, detectMime, uploadLimit } from '../supabase/functions/media-upload/handler.ts'

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

const server = createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})
const provider = createReplicate(required('REPLICATE_API_TOKEN'))
const storage = server.storage.from('cfa-private-media')

type Claim = {
  id: string; brandId: string; model: string; blueprintId: string; sceneId: string; durationMs: number
  direction: { videoPrompt?: string; description?: string } | null
  kind?: string
  draft?: Record<string, unknown>
  modelSettings?: Record<string, unknown>
}

async function rpc<T>(name: string, args: object) {
  const { data, error } = await server.rpc(name, args)
  if (error) throw new Error(`${name} failed (database code ${error.code})`)
  return data as T
}

async function claim() {
  const job = await rpc<Claim | null>('cfa_claim_scene', { p_provider: 'replicate' })
  if (!job) { console.log('No eligible Replicate production jobs.'); return }
  const prompt = job.direction?.videoPrompt?.trim() || job.direction?.description?.trim()
  const kind = job.kind ?? 'scene_video'
  const settings = job.modelSettings ?? {}
  const draft = job.draft ?? {}
  const field = (key: string) => typeof draft[key] === 'string' ? draft[key].trim() : ''
  const text = kind === 'image_generate' ? field('prompt') : kind === 'audio_narration' ? field('narration') : prompt
  if (!text || !isModelVersion(job.model) || !['scene_video','image_generate','audio_narration'].includes(kind)) {
    await rpc('cfa_close_scene', { p_job: job.id, p_actual: 0, p_output: null, p_retry_safe: true })
    console.log(`Job ${job.id} failed validation before contacting the provider.`)
    return
  }
  try {
    const imageRatio: Record<string, string> = { square: '1:1', portrait: '4:5', wide: '16:9' }
    const ratio = imageRatio[field('preset')]
    const style = field('style').slice(0, 120)
    const speed = typeof draft.speed === 'number' && draft.speed >= 0.5 && draft.speed <= 2 ? draft.speed : null
    const result = kind === 'scene_video'
      ? await provider.submit(job.model, text, process.env.REPLICATE_SEND_DURATION === 'true' ? job.durationMs / 1000 : undefined)
      : kind === 'image_generate'
        ? await provider.submitInput(job.model, {
          prompt: style ? text + '\nVisual style: ' + style : text,
          ...(settings.send_aspect_ratio === true && ratio && { aspect_ratio: ratio }),
        })
        : await provider.submitInput(job.model, {
          text,
          ...(settings.send_language === true && field('language') && { language: field('language') }),
          ...(settings.send_voice === true && typeof settings.voice === 'string' && { voice: settings.voice }),
          ...(settings.send_speed === true && speed !== null && { speed }),
        })
    try {
      await rpc('cfa_report_scene', { p_job: job.id, p_external_ref: result.id })
    } catch {
      throw new Error(`Persist provider reference ${result.id} for job ${job.id} before polling. Do not resubmit.`)
    }
    console.log(`Job ${job.id} accepted by provider. Poll it to reconcile the result.`)
  } catch (failure) {
    console.error(`Job ${job.id} remains claimed. Reconcile provider submission before releasing credits or retrying.`)
    throw failure
  }
}

async function readArtifact(url: URL) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
  if (!response.ok || !response.body || Number(response.headers.get('Content-Length')) > uploadLimit) {
    throw new Error('Artifact could not be retrieved within the media limit')
  }
  const reader = response.body.getReader()
  const bytes = new Uint8Array(uploadLimit)
  let used = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (used + value.length > uploadLimit) {
        await reader.cancel()
        throw new Error('Artifact exceeds the media limit')
      }
      bytes.set(value, used)
      used += value.length
    }
  } finally { reader.releaseLock() }
  const artifact = bytes.slice(0, used)
  return artifact
}

async function poll(id: string, reconciliation?: string) {
  const { data: job, error } = await server.from('generation_jobs')
    .select('id,brand_id,approved_by,status,job_type,provider_models!inner(provider),job_attempts(external_job_id)')
    .eq('id', id).in('job_type', ['scene_video','image_generate','audio_narration']).eq('provider_models.provider', 'replicate').maybeSingle()
    .overrideTypes<{
      id: string; brand_id: string; approved_by: string | null; status: string; job_type: string
      job_attempts: { external_job_id: string | null }[]
    }, { merge: false }>()
  if (error || !job) throw new Error('Replicate job is unavailable')
  if (job.status === 'completed') { console.log('This job is already completed.'); return }
  const ref = job.job_attempts[0]?.external_job_id
  if (job.status !== 'processing' || !ref) throw new Error('This job has no confirmed provider reference')
  const prediction = await provider.read(ref)
  if (reconciliation !== undefined) {
    if (!['failed', 'canceled'].includes(prediction.status)) throw new Error('Only confirmed failed or cancelled predictions can be reconciled here')
    if (!/^\d+(?:\.\d{1,6})?$/.test(reconciliation)) throw new Error('Enter the verified charge in credits, with up to six decimal places')
    const retrySafe = Number(reconciliation) === 0
    await rpc('cfa_close_scene', { p_job: job.id, p_actual: reconciliation, p_output: null, p_retry_safe: retrySafe })
    console.log(`Job ${job.id} reconciled using the operator-verified charge.`)
    return
  }
  if (prediction.status !== 'succeeded') {
    console.log(`Provider state: ${prediction.status}.`)
    if (prediction.status === 'failed' || prediction.status === 'canceled') {
      console.log('Reconcile the actual charge before closing this job. Automatic retry is disabled.')
    }
    return
  }
  if (!job.approved_by) throw new Error('Approver no longer exists. Resolve the job manually.')
  const { data: approved, error: priceError } = await server.from('credit_ledger')
    .select('reserved_delta').eq('idempotency_key', 'production:reserve:' + job.id).single()
  if (priceError) throw new Error('Approved quote is unavailable')
  const bytes = await readArtifact(outputUrl(prediction.output))
  const mime = detectMime(bytes)
  const extensions = { 'video/mp4': 'mp4', 'audio/wav': 'wav', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
  if (!mime || (job.job_type === 'scene_video' && mime !== 'video/mp4') ||
      (job.job_type === 'audio_narration' && mime !== 'audio/wav') ||
      (job.job_type === 'image_generate' && !mime.startsWith('image/'))) {
    throw new Error('Provider returned an unsupported artifact format for this job')
  }
  const extension = extensions[mime]
  const verificationDir = await mkdtemp(join(tmpdir(), 'cfa-provider-'))
  try {
    const file = 'artifact.' + extension
    await writeFile(join(verificationDir, file), bytes)
    if (mime.startsWith('image/')) await validateImage(file, verificationDir)
    else await mediaDuration(file, verificationDir)
  } finally {
    await rm(verificationDir, { recursive: true, force: true })
  }
  const digest = await checksum(bytes)
  const args = {
    p_actor: job.approved_by, p_brand_id: job.brand_id, p_asset_id: null, p_version_id: job.id,
    p_name: 'Generated ' + job.job_type + ' ' + job.id + '.' + extension, p_category: mime.split('/')[0], p_mime_type: mime,
    p_size: bytes.length, p_checksum: digest,
  }
  const media = await rpc<{ path: string; versionId: string; verified: boolean }>(
    'cfa_ingest_media', { ...args, p_finalize: false },
  )
  if (!media.verified) {
    const { error: uploadError } = await storage.upload(media.path, bytes, { contentType: mime, upsert: false })
    if (uploadError) {
      const existing = await storage.download(media.path)
      if (existing.error || !existing.data || existing.data.size !== bytes.length ||
          await checksum(new Uint8Array(await existing.data.arrayBuffer())) !== digest) {
        throw new Error('Private storage write could not be confirmed')
      }
    }
    await rpc('cfa_ingest_media', { ...args, p_finalize: true })
  }
  // The customer contract is the explicit fixed, approved credit price for a successfully stored scene.
  await rpc('cfa_close_scene', {
    p_job: job.id, p_actual: approved.reserved_delta, p_output: media.versionId, p_retry_safe: false,
  })
  console.log(`Job ${job.id} completed with a verified private media artifact.`)
}

const [action, id, actual] = process.argv.slice(2)
try {
  if (action === 'claim') await claim()
  else if (action === 'poll-pending') {
    const queue=await server.from('generation_jobs').select('id,provider_models!inner(provider),job_attempts!inner(external_job_id)')
      .eq('provider_models.provider','replicate').eq('status','processing').not('job_attempts.external_job_id','is',null)
      .in('job_type',['scene_video','image_generate','audio_narration']).order('created_at').order('id').limit(3)
    if(queue.error)throw new Error('Provider polling queue unavailable')
    for(const job of queue.data)await poll(job.id)
  }
  else if (action === 'poll' && id) await poll(id)
  else if (action === 'reconcile' && id && actual !== undefined) await poll(id, actual)
  else throw new Error('Use claim, poll JOB_UUID, or reconcile JOB_UUID VERIFIED_CREDITS')
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Production worker failed')
  process.exitCode = 1
}
