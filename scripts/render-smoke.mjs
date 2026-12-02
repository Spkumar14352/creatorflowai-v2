/* global console,process */
import {performance} from 'node:perf_hooks'
import {execFileSync} from 'node:child_process'
import {mkdir,cp,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {mixTimeline,probeMedia} from '../workers/mix.ts'
import {makeMediaPreviews} from '../workers/media-previews.ts'
import {inspectFile} from '../workers/media-stream.ts'
import {serializeSubtitles} from '../src/features/production/subtitles.ts'

const target=resolve(process.argv[2]??join(tmpdir(),'cfa-render-smoke-'+process.pid))
const duration=Number(process.argv[3]??3)
const profile=process.argv[4]??'portrait-720'
const fps=Number(process.argv[5]??25)
const sample=({te:'తెలుగు కథ',hi:'हिन्दी कहानी',ta:'தமிழ் கதை'})[process.argv[6]??'te']
if(!sample)throw new Error('Use te, hi or ta')
const font=process.env['CFA_RENDER_FONT_'+(process.argv[6]??'te').toUpperCase()]
if(!font)throw new Error('Set the language-specific CFA_RENDER_FONT variable')
await mkdir(target,{recursive:true})
const run=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',...args],{cwd:target,stdio:'pipe'})
run(['-f','lavfi','-i','color=c=0x293657:s=320x180:r=24','-t',String(duration),'-c:v','libx264','-threads','1','master.mp4'])
run(['-f','lavfi','-i','sine=f=440:r=48000','-t','2','dialogue.wav'])
run(['-f','lavfi','-i','sine=f=220:r=48000','-t','2','music.wav'])
await cp(font,join(target,'render-font.ttf'))
const clip=(track,id,asset,volume,text=null)=>({track,id,assetVersionId:asset,volume,text,
 startMs:300,sourceMs:0,durationMs:1500,transition:'fade'})
const clips=[
 clip('dialogue','dialogue','voice',70),clip('music','music','music',35),
 clip('subtitles','telugu',null,100,sample),
]
const sources=new Map([['voice',{file:'dialogue.wav',image:false}],['music',{file:'music.wav',image:false}]])
const began=performance.now()
try {
 if(duration>90){
  await assert.rejects(mixTimeline(target,clips,sources,profile,fps),/exceeds renderer limits/)
  console.log(JSON.stringify({duration,profile,fps,status:'rejected by configured limit'}))
 } else {
  await mixTimeline(target,clips,sources,profile,fps)
  const info=await inspectFile(join(target,'output.mp4'),8388608)
  assert.equal(info.mime,'video/mp4')
  const media=await probeMedia('output.mp4',target)
  const video=media.streams.find((stream)=>stream.codec_type==='video')
  run(['-ss','0.8','-i','output.mp4','-frames:v','1','-threads','1','subtitle-frame.png'])
  const pixels=execFileSync('ffmpeg',['-loglevel','error','-i',join(target,'subtitle-frame.png'),'-f','rawvideo','-pix_fmt','rgb24','-'],{maxBuffer:8*1024*1024})
  assert.ok(pixels.some((channel)=>channel>220),'Expected bright subtitle pixels over a dark source')
  assert.ok(serializeSubtitles(clips,'srt').includes(sample))
  assert.match(serializeSubtitles(clips,'vtt'),/WEBVTT/)
  if(duration<=3){
   await cp(join(target,'output.mp4'),join(target,'source.mp4'))
   const preview=await makeMediaPreviews(target,'source.mp4',duration,true)
   assert.ok(preview.derived.poster.bytes>0)
   assert.ok(preview.derived.proxy.bytes>0)
   assert.equal(preview.waveform.length,64)
   assert.ok(preview.waveform.some((level)=>level>0))
   await assert.rejects(inspectFile(join(target,'output.mp4'),100),/configured size limit/)
  }
  console.log(JSON.stringify({duration,verifiedDuration:Number(media.format.duration),profile,fps,width:video.width,height:video.height,
    seconds:Number(((performance.now()-began)/1000).toFixed(2)),bytes:info.bytes,checksum:info.checksum,language:process.argv[6]??'te'}))
 }
} finally {
 if(!process.argv[2])await rm(target,{recursive:true,force:true})
}
