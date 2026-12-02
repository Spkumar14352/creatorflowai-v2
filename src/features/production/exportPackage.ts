import type { SupabaseClient } from '@supabase/supabase-js'
import { requestMediaDownload } from './media'
import { serializeSubtitles } from './subtitles'
import type { Clip } from './timeline'

const fileLimit=8*1024*1024
type Asset = {id:string;asset_id:string;size_bytes:number;checksum:string;mime_type:string}
type Export = {id:string;project_id:string;timeline_version_id:string;output_version_id:string;settings:Record<string,unknown>}
type Artifact = {filename:string;size:number;checksum:string}

async function sha256(bytes:Uint8Array<ArrayBuffer>) {
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),(item)=>item.toString(16).padStart(2,'0')).join('')
}

async function getBytes(url:string,size:number,signal:AbortSignal) {
  const response=await fetch(url,{redirect:'error',signal})
  if(!response.ok||!response.body)throw new Error('An authorized artifact could not be opened')
  const bytes=new Uint8Array(size)
  const reader=response.body.getReader()
  let offset=0
  try {
    for(;;){
      const item=await reader.read()
      if(item.done)break
      if(offset+item.value.length>size)throw new Error('Artifact size differs from its record')
      bytes.set(item.value,offset)
      offset+=item.value.length
    }
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
  if(offset!==size)throw new Error('Artifact size differs from its record')
  return bytes
}

export async function buildVideoPackage(client:SupabaseClient,brand:string,id:string,signal:AbortSignal) {
  const result=await client.from('exports').select('id,project_id,timeline_version_id,output_version_id,settings')
    .eq('brand_id',brand).eq('id',id).eq('export_type','timeline_mp4').eq('status','verified')
    .abortSignal(signal).maybeSingle().overrideTypes<Export,{merge:false}>()
  if(result.error||!result.data?.output_version_id||!result.data.timeline_version_id)throw new Error('Verified timeline export unavailable')
  const record=result.data
  const timeline=await client.from('timeline_versions').select('tracks,language,version_no,raw_master_version_id')
    .eq('brand_id',brand).eq('project_id',record.project_id).eq('id',record.timeline_version_id)
    .abortSignal(signal).maybeSingle()
  if(timeline.error||!timeline.data||!Array.isArray(timeline.data.tracks))throw new Error('Saved timeline unavailable')
  const {default:JSZip}=await import('jszip')
  const zip=new JSZip()
  const files:Artifact[]=[]
  const missing=['audio/narration.wav','audio/final-mix.wav','thumbnails/thumbnail.png','documents/script.json',
    'documents/storyboard.json','documents/seo-package.json']
  async function add(filename:string,bytes:Uint8Array<ArrayBuffer>,checksum?:string) {
    const digest=await sha256(bytes)
    if(checksum&&digest!==checksum)throw new Error('Artifact checksum does not match')
    files.push({filename,size:bytes.length,checksum:digest})
    zip.file(filename,bytes)
  }
  async function addVideo(versionId:string,filename:string,required:boolean) {
    const version=await client.from('asset_versions').select('id,asset_id,size_bytes,checksum,mime_type')
      .eq('brand_id',brand).eq('id',versionId).not('verified_at','is',null)
      .abortSignal(signal).maybeSingle().overrideTypes<Asset,{merge:false}>()
    const asset=version.data
    if(version.error||!asset||asset.mime_type!=='video/mp4'||!Number.isSafeInteger(asset.size_bytes)||
       asset.size_bytes<1||asset.size_bytes>fileLimit||!(/^[0-9a-f]{64}$/).test(asset.checksum)){
      if(required)throw new Error('Verified video is outside the package limits')
      missing.push(filename);return
    }
    const url=await requestMediaDownload(client,brand,asset.asset_id,asset.id,signal)
    await add(filename,await getBytes(url,asset.size_bytes,signal),asset.checksum)
  }
  await addVideo(record.output_version_id,'video/final-video.mp4',true)
  if(timeline.data.raw_master_version_id)await addVideo(timeline.data.raw_master_version_id,'video/raw-visual-master.mp4',false)
  else missing.push('video/raw-visual-master.mp4')
  const clips=timeline.data.tracks as Clip[]
  if(clips.some((clip)=>clip.track==='subtitles')){
    for(const format of ['srt','vtt'] as const){
      await add('subtitles/captions.'+format,new TextEncoder().encode(serializeSubtitles(clips,format)))
    }
  } else missing.push('subtitles/captions.srt','subtitles/captions.vtt')
  const {profile,fps,planHash}=record.settings
  zip.file('manifest.json',JSON.stringify({project:record.project_id,export:record.id,timeline:record.timeline_version_id,
    language:timeline.data.language,timelineRevision:timeline.data.version_no,render:{profile,fps,planHash},
    createdAt:new Date().toISOString(),files,missingOptionalArtifacts:missing},null,2))
  return zip.generateAsync({type:'blob',streamFiles:true,compression:'STORE'})
}
