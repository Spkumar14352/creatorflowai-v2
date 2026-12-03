import {openAsBlob} from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { copyFile, mkdtemp, rm, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { uploadLimit } from '../supabase/functions/media-upload/handler.ts'
import { composeFactoryScenes, mediaDuration, mixTimeline, probeMedia } from './mix.ts'
import { cachePrivateMedia, inspectFile } from './media-stream.ts'
import { createHash } from 'node:crypto'
import { renderFormat } from '../src/features/production/renderProfiles.ts'

type Plan = { brand: string; project: string; timeline: string; profile: string; fps: number; master: string | null; sceneDurationMs?: number; studioVariant?: string; studioFit?: 'fit' | 'crop'; variantDurationMs?: number; clips: Clip[];
  sources: {id: string; checksum: string; size: number; mime: string}[] }
type Claim = { exportId: string; lease: string; plan: Plan; planHash: string; canonicalPlan: string; factoryDurationMs?: number | null }
const enabledProfiles=(process.env.CFA_RENDER_PROFILES??'').split(',').filter((value)=>value&&(value!=='landscape-1080-5m'||process.env.CFA_ENABLE_EXTENDED_RENDER==='true'))
for (const profile of enabledProfiles) renderFormat(profile,24)
import { tracks, type Clip } from '../src/features/production/timeline.ts'

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}
const supabaseUrl=required('SUPABASE_URL')
const storageOrigin=new URL(supabaseUrl).origin
const client = createClient(supabaseUrl, required('SUPABASE_SERVICE_ROLE_KEY'), {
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

async function update(claim: Claim, stage: string, output: string | null = null) {
  await rpc('cfa_profile_render_update',{p_export:claim.exportId,p_lease:claim.lease,p_stage:stage,p_output:output})
}

function factoryArtifactId(exportId: string, kind: string) {
  const key=createHash('md5').update(exportId+':'+kind).digest('hex')
  return key.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
}

async function render(exportId: string, claim?: Claim) {
  const { data: record, error } = await client.from('exports')
    .select('id,brand_id,project_id,timeline_version_id,settings,status').eq('id', exportId)
    .eq('export_type', 'timeline_mp4').maybeSingle()
  if (error || !record) throw new Error('Timeline export is unavailable')
  if (record.status === 'verified') return
  if (Boolean(record.settings.profile) !== Boolean(claim)) throw new Error('This export requires its designated worker lease')
  if (claim && (createHash('sha256').update(claim.canonicalPlan).digest('hex') !== claim.planHash ||
      claim.plan.timeline !== record.timeline_version_id || claim.plan.brand !== record.brand_id ||
      claim.plan.project !== record.project_id || claim.plan.profile !== record.settings.profile ||
      claim.plan.fps !== record.settings.fps)) throw new Error('Render plan could not be verified')
  if (record.status !== 'processing') throw new Error('Claim the export before rendering')
  const { data: saved, error: missing } = await client.from('timeline_versions').select('tracks,raw_master_version_id')
    .eq('id', record.timeline_version_id).eq('brand_id', record.brand_id).eq('project_id', record.project_id).single()
  const sceneDuration=claim?.plan.sceneDurationMs
  if (missing || (!saved.raw_master_version_id && sceneDuration==null)) throw new Error('Saved timeline is unavailable')
  if (sceneDuration!=null && (sceneDuration!==claim?.factoryDurationMs || saved.raw_master_version_id!==null))
    throw new Error('Factory scene timeline does not match the render claim')
  if (claim && claim.plan.master !== saved.raw_master_version_id) throw new Error('Raw visual master changed')
  const extended=claim?.plan.profile==='landscape-1080-5m'
  const inputLimit=extended?67108864:uploadLimit
  const outputLimit=extended?33554432:uploadLimit
  const clips = claim?.plan.clips ?? saved.tracks as Clip[]
  validate(clips)

  const { data: prior, error: metadataError } = await client.from('asset_versions').select('id,verified_at')
    .eq('id', exportId).eq('brand_id', record.brand_id).maybeSingle()
  if (metadataError) throw new Error('Could not check prior render')
  if (prior?.verified_at) {
    if(claim) {
      await update(claim,'output_verified')
      await update(claim,'completed',prior.id)
    } else await rpc('cfa_finish_timeline_render', { p_export: exportId, p_output: prior.id })
    return
  }

  const cwd = await mkdtemp(join(tmpdir(), 'cfa-render-'))
  let leaseLost=false
  let heartbeatInProgress=false
  const heartbeat=extended&&claim?setInterval(()=>{
    if(heartbeatInProgress||leaseLost)return
    heartbeatInProgress=true
    void Promise.resolve(client.rpc('cfa_extended_render_heartbeat',{p_export:exportId,p_lease:claim.lease})
      .abortSignal(AbortSignal.timeout(15000))).then(({error,data})=>{
        if(error||data!==true)leaseLost=true
      },()=>{leaseLost=true}).finally(()=>{heartbeatInProgress=false})
  },45000):null
  try {
    const masterId=saved.raw_master_version_id as string | null
    const ids = [...new Set([...(masterId ? [masterId] : []), ...clips.flatMap((clip) => clip.assetVersionId ? [clip.assetVersionId] : [])])]
    const disk=await statfs(cwd)
    if(disk.bavail*disk.bsize < (extended?268435456+outputLimit*4:(ids.length+4)*uploadLimit)) throw new Error('Insufficient temporary disk for this render')
    const sources = new Map<string, { file: string; image: boolean }>()
    for (const [index, id] of ids.entries()) {
      if(leaseLost)throw new Error('Extended render lease unavailable')
      const { data: version, error } = await client.from('asset_versions')
        .select('mime_type,size_bytes,storage_path,checksum,media_assets!inner(archived_at)')
        .eq('id', id).eq('brand_id', record.brand_id).not('verified_at', 'is', null)
        .is('media_assets.archived_at', null).single()
      if (error || !version || !ext.has(version.mime_type) || !version.checksum ||
          !version.size_bytes || version.size_bytes > inputLimit) throw new Error('Source media is unavailable or unsupported')
      const pinned=claim?.plan.sources.find((source)=>source.id===id)
      if(claim&&(!pinned||pinned.checksum!==version.checksum||pinned.size!==version.size_bytes||pinned.mime!==version.mime_type)) {
        throw new Error('Stored source differs from the render plan')
      }
      if (id === masterId && version.mime_type !== 'video/mp4') throw new Error('Master must be MP4')
      const file = id === masterId ? 'master.mp4' : `input-${index}.${ext.get(version.mime_type)}`
      const signed=await storage.createSignedUrl(version.storage_path,60)
      if(signed.error||!signed.data)throw new Error('Could not authorize render source')
      await cachePrivateMedia(signed.data.signedUrl,storageOrigin,join(cwd,file),{
        bytes:version.size_bytes,checksum:version.checksum,mime:version.mime_type,
      })
      sources.set(id, { file, image: version.mime_type.startsWith('image/') })
    }
    if (clips.some((clip) => clip.text !== null && clip.text !== undefined)) {
      const language = String(record.settings.language ?? '').split('-')[0].toUpperCase()
      const font = /^[A-Z]{2,3}$/.test(language) ? process.env['CFA_RENDER_FONT_' + language] : undefined
      await copyFile(font ?? required('CFA_RENDER_FONT'), join(cwd, 'render-font.ttf'))
    }
    if(leaseLost)throw new Error('Extended render lease unavailable')
    if (claim?.plan.studioVariant && claim.plan.variantDurationMs != null) {
      for (const clip of clips.filter((item)=>item.track==='dialogue')) {
        const sound=sources.get(clip.assetVersionId??'')
        if (!sound || Math.abs(await mediaDuration(sound.file,cwd)*1000-claim.plan.variantDurationMs)>120)
          throw new Error('Replacement narration duration does not match the exact variant')
      }
    }
    if(claim)await update(claim,'rendering')
    if (claim && sceneDuration!=null) {
      const derivatives={raw_master:factoryArtifactId(exportId,'raw_master'),thumbnail:factoryArtifactId(exportId,'thumbnail')}
      const {data:existingArtifacts,error:artifactError}=await client.from('asset_versions')
        .select('id,storage_path,checksum,size_bytes,mime_type').eq('brand_id',record.brand_id)
        .in('id',Object.values(derivatives)).not('verified_at','is',null)
      if (artifactError) throw new Error('Factory artifact recovery could not be verified')
      const existingMaster=existingArtifacts.find((item)=>item.id===derivatives.raw_master)
      if(existingMaster) {
        if(existingMaster.mime_type!=='video/mp4'||!existingMaster.checksum||!existingMaster.size_bytes||existingMaster.size_bytes>uploadLimit)
          throw new Error('Verified Factory master is unavailable')
        const signed=await storage.createSignedUrl(existingMaster.storage_path,60)
        if(signed.error||!signed.data)throw new Error('Could not authorize existing Factory master')
        await cachePrivateMedia(signed.data.signedUrl,storageOrigin,join(cwd,'master.mp4'),{
          mime:existingMaster.mime_type,checksum:existingMaster.checksum,bytes:existingMaster.size_bytes,
        })
      }
      await composeFactoryScenes(cwd,clips,sources,claim.plan.profile,claim.plan.fps,sceneDuration,Boolean(existingMaster),claim.plan.studioFit)
      for (const [kind,file,mime] of [['raw_master','master.mp4','video/mp4'],['thumbnail','thumbnail.jpg','image/jpeg']] as const) {
        const versionId=derivatives[kind]
        if (existingArtifacts.some((item)=>item.id===versionId)) {
          await rpc('cfa_factory_register_render_artifact',{p_export:exportId,p_lease:claim.lease,p_kind:kind,p_version:versionId})
          continue
        }
        const derivative=await inspectFile(join(cwd,file),uploadLimit)
        if(derivative.mime!==mime)throw new Error('Factory derivative failed validation')
        const params={p_actor:record.settings.requestedBy,p_brand_id:record.brand_id,p_asset_id:null,p_version_id:versionId,
          p_name:file,p_category:mime.split('/')[0],p_mime_type:mime,p_size:derivative.bytes,p_checksum:derivative.checksum}
        const registered=await rpc<{path:string;verified:boolean}>('cfa_ingest_media',{...params,p_finalize:false})
        if (!registered.verified) {
          const sent=await storage.upload(registered.path,await openAsBlob(join(cwd,file),{type:mime}),{contentType:mime,upsert:false})
          if (sent.error) {
            const existing=await storage.createSignedUrl(registered.path,60)
            if(existing.error||!existing.data)throw new Error('Factory derivative storage write failed')
            await cachePrivateMedia(existing.data.signedUrl,storageOrigin,join(cwd,'verified-'+file),{...derivative,mime})
          }
          await rpc('cfa_ingest_media',{...params,p_finalize:true})
        }
        await rpc('cfa_factory_register_render_artifact',{p_export:exportId,p_lease:claim.lease,p_kind:kind,p_version:versionId})
      }
    } else await mixTimeline(cwd, clips, sources, claim?.plan.profile, claim?.plan.fps,'production',undefined,claim?.plan.studioFit)
    if (claim?.factoryDurationMs != null) {
      const probe = await probeMedia('output.mp4',cwd)
      const duration = Number(probe.format.duration)
      if (!Number.isFinite(duration) || Math.abs(duration * 1000 - claim.factoryDurationMs) > 200)
        throw new Error('Factory render does not match approved duration')
    }
    const output = await inspectFile(join(cwd,'output.mp4'),outputLimit)
    if(leaseLost)throw new Error('Extended render lease unavailable')
    if (output.mime !== 'video/mp4') throw new Error('Rendered artifact failed validation')
    if(claim)await update(claim,'output_verified')
    const outputFile=join(cwd,'output.mp4')
    const digest=output.checksum
    const renderActor=record.settings.requestedBy
    const renderBrand=record.brand_id
    function ingest(finalize:boolean) {
      return extended&&claim
        ?rpc<{path:string;verified:boolean}>('cfa_extended_render_ingest',{p_export:exportId,p_lease:claim.lease,
          p_size:output.bytes,p_checksum:digest,p_finalize:finalize})
        :rpc<{path:string;verified:boolean}>('cfa_ingest_media',{
          p_actor:renderActor,p_brand_id:renderBrand,p_asset_id:null,p_version_id:exportId,
          p_name:'Timeline '+exportId+'.mp4',p_category:'video',p_mime_type:'video/mp4',
          p_size:output.bytes,p_checksum:digest,p_finalize:finalize,
        })
    }
    const version=await ingest(false)
    if (!version.verified) {
      const { error: uploadError } = await storage.upload(version.path,await openAsBlob(outputFile,{type:'video/mp4'}), { contentType: 'video/mp4', upsert: false })
      if (uploadError) {
        const existing=await storage.createSignedUrl(version.path,60)
        if(existing.error||!existing.data)throw new Error('Private storage write failed')
        await cachePrivateMedia(existing.data.signedUrl,storageOrigin,join(cwd,'verified-output.mp4'),{
          bytes:output.bytes,checksum:digest,mime:'video/mp4',
        })
      }
      await ingest(true)
    }
    if(claim)await update(claim,'completed',exportId)
    else await rpc('cfa_finish_timeline_render', { p_export: exportId, p_output: exportId })
    console.log(`Export ${exportId} verified in private storage.`)
  } finally {
    if(heartbeat)clearInterval(heartbeat)
    await rm(cwd, { recursive: true, force: true })
  }
}

const [action, id] = process.argv.slice(2)
try {
  if (action === 'profile-claim') {
    if(!enabledProfiles.length)throw new Error('Set CFA_RENDER_PROFILES to approved worker capabilities')
    const claim=await rpc<Claim|null>('cfa_profile_render_claim',{p_profiles:enabledProfiles})
    if(claim) {
      try { await render(claim.exportId,claim) }
      catch (error) {
        await update(claim,'retryable').catch(()=>{})
        throw error
      }
    } else console.log('No eligible profile renders.')
  } else if (action === 'claim') {
    const job = await rpc<string | null>('cfa_claim_timeline_render')
    if (job) {
      console.log(`Claimed export ${job}.`)
      await render(job)
    } else console.log('No queued timeline exports.')
  } else if (action === 'resume' && id) await render(id)
  else if (action === 'fail' && id) {
    const result=await client.from('exports').select('settings').eq('id',id).single()
    if(result.error||result.data.settings.profile)throw new Error('Only legacy renders can be failed manually')
    await rpc('cfa_finish_timeline_render',{p_export:id,p_output:null})
  }
  else throw new Error('Use profile-claim, claim, resume EXPORT_UUID, or fail EXPORT_UUID')
} catch (failure) {
  // execFile errors may contain FFmpeg diagnostics and user-derived details; do not expose them to callers.
  console.error(failure instanceof Error && !('cmd' in failure) ? failure.message : 'Renderer failed. Review the claimed export before resuming.')
  process.exitCode = 1
}
