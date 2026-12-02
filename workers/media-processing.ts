import { createClient } from '@supabase/supabase-js'
import { mkdtemp, readFile, rm, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeMediaPreviews } from './media-previews.ts'
import { cachePrivateMedia } from './media-stream.ts'
import { probeMedia, verifyDecodable } from './mix.ts'

type Upload = { id: string; lease: string; bytes: number; mime: string; object_path: string }

function required(name: string) {
  const value=process.env[name]
  if(!value)throw new Error('Missing '+name)
  return value
}

async function run() {
  const url=required('SUPABASE_URL')
  const client=createClient(url,required('SUPABASE_SERVICE_ROLE_KEY'),{auth:{autoRefreshToken:false,persistSession:false}})
  const storage=client.storage.from('cfa-private-media')
  const {data,error}=await client.rpc('cfa_large_media_claim')
  if(error)throw new Error('Media queue unavailable')
  if(!data)return
  const job=data as Upload
  const finish=(checksum:string|null,metadata:object|null)=>client.rpc('cfa_large_media_finish',{
    p_id:job.id,p_lease:job.lease,p_checksum:checksum,p_metadata:metadata,
  })
  const cwd=await mkdtemp(join(tmpdir(),'cfa-media-'))
  try {
    const disk=await statfs(cwd)
    if(job.bytes>67108864||disk.bavail*disk.bsize<job.bytes*2)throw new Error('Media exceeds worker resources')
    const file=job.mime==='video/mp4'?'source.mp4':'source.wav'
    const signed=await storage.createSignedUrl(job.object_path,60)
    if(signed.error||!signed.data)throw new Error('Uploaded object unavailable')
    const found=await cachePrivateMedia(signed.data.signedUrl,new URL(url).origin,join(cwd,file),job)
    const metadata=await probeMedia(file,cwd)
    const duration=Number(metadata.format.duration)
    const video=metadata.streams.filter((stream)=>stream.codec_type==='video')
    const audio=metadata.streams.filter((stream)=>stream.codec_type==='audio')
    if(!Number.isFinite(duration)||duration<=0||duration>600||video.length>1||audio.length>1||
      (job.mime==='video/mp4'?(video.length!==1||video[0].codec_name!=='h264'||
        !video[0].width||!video[0].height||Math.max(video[0].width,video[0].height)>1920||
        Math.min(video[0].width,video[0].height)>1080||(audio.length>0&&audio[0].codec_name!=='aac'))
        :(video.length!==0||audio.length!==1||!['pcm_s16le','pcm_s24le'].includes(audio[0].codec_name??'')))) {
      throw new Error('Media codec, duration or dimensions exceed worker limits')
    }
    await verifyDecodable(file,cwd)
    const previews=await makeMediaPreviews(cwd,file,duration,audio.length>0)
    for(const kind of ['poster','proxy'] as const){
      if(!previews.derived[kind])continue
      const name=kind==='poster'?'poster.png':'proxy.mp4'
      const path=job.object_path.replace(/source\.(mp4|wav)$/,name)
      const bytes=await readFile(join(cwd,name))
      const uploaded=await storage.upload(path,bytes,{contentType:kind==='poster'?'image/png':'video/mp4',upsert:false})
      if(uploaded.error){
        const existing=await storage.createSignedUrl(path,60)
        if(existing.error||!existing.data)throw new Error('Could not verify derived media storage')
        await cachePrivateMedia(existing.data.signedUrl,new URL(url).origin,join(cwd,'stored-'+name),{
          bytes:previews.derived[kind].bytes,checksum:previews.derived[kind].checksum,mime:kind==='poster'?'image/png':'video/mp4',
        })
      }
    }
    const result=await finish(found.checksum,{...metadata,...previews,verification:'decoded',frameRate:'source may be variable'})
    if(result.error)throw new Error('Could not register verified media')
    console.log('Verified media session '+job.id)
  } catch {
    await finish(null,null)
    throw new Error('Media validation failed or requires operator attention')
  } finally { await rm(cwd,{recursive:true,force:true}) }
}

try { await run() } catch {
  console.error('Media processing failed. Review the job state and worker configuration.')
  process.exitCode=1
}
