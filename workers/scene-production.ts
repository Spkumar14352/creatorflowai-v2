import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaDuration } from './mix.ts'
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
  direction: { videoPrompt?: string; description?: string }
}

async function rpc<T>(name: string, args: object) {
  const { data, error } = await server.rpc(name, args)
  if (error) throw new Error(`${name} failed (database code ${error.code})`)
  return data as T
}

async function claim() {
  const job = await rpc<Claim | null>('cfa_claim_scene', { p_provider: 'replicate' })
  if (!job) { console.log('No eligible Replicate scene jobs.'); return }
  const prompt = job.direction.videoPrompt?.trim() || job.direction.description?.trim()
  if (!prompt || !isModelVersion(job.model)) {
    await rpc('cfa_close_scene', { p_job: job.id, p_actual: 0, p_output: null, p_retry_safe: true })
    console.log(`Job ${job.id} failed validation before contacting the provider.`)
    return
  }
  try {
    const result = await provider.submit(job.model, prompt,
      process.env.REPLICATE_SEND_DURATION === 'true' ? job.durationMs / 1000 : undefined)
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
  if (detectMime(artifact) !== 'video/mp4') throw new Error('Provider artifact is not a supported MP4')
  return artifact
}

async function poll(id: string, reconciliation?: string) {
  const { data: job, error } = await server.from('generation_jobs')
    .select('id,brand_id,approved_by,status,provider_models!inner(provider),job_attempts(external_job_id)')
    .eq('id', id).eq('job_type', 'scene_video').eq('provider_models.provider', 'replicate').maybeSingle()
    .overrideTypes<{
      id: string; brand_id: string; approved_by: string | null; status: string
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
  const verificationDir = await mkdtemp(join(tmpdir(), 'cfa-scene-'))
  try {
    await writeFile(join(verificationDir, 'scene.mp4'), bytes)
    await mediaDuration('scene.mp4', verificationDir)
  } finally {
    await rm(verificationDir, { recursive: true, force: true })
  }
  const digest = await checksum(bytes)
  const args = {
    p_actor: job.approved_by, p_brand_id: job.brand_id, p_asset_id: null, p_version_id: job.id,
    p_name: 'Generated scene ' + job.id + '.mp4', p_category: 'video', p_mime_type: 'video/mp4',
    p_size: bytes.length, p_checksum: digest,
  }
  const media = await rpc<{ path: string; versionId: string; verified: boolean }>(
    'cfa_ingest_media', { ...args, p_finalize: false },
  )
  if (!media.verified) {
    const { error: uploadError } = await storage.upload(media.path, bytes, { contentType: 'video/mp4', upsert: false })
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
  else if (action === 'poll' && id) await poll(id)
  else if (action === 'reconcile' && id && actual !== undefined) await poll(id, actual)
  else throw new Error('Use claim, poll JOB_UUID, or reconcile JOB_UUID VERIFIED_CREDITS')
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Production worker failed')
  process.exitCode = 1
}
