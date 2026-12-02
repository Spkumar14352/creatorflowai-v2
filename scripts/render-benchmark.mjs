/* global process, console */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFile,mkdir,stat,readdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {performance} from 'node:perf_hooks'
import {mixTimeline,probeMedia} from '../workers/mix.ts'
import {inspectFile} from '../workers/media-stream.ts'

const profile=process.argv[3]??'landscape-1080'
const duration=Number(process.argv[4]??300)
if(!process.argv[2]||![30,60,90,300].includes(duration)||!process.env.CFA_RENDER_FONT_TE)
 throw Error('Use npm run benchmark:render -- OUTPUT_DIRECTORY PROFILE [30|60|90|300] and set CFA_RENDER_FONT_TE')
const root=resolve(process.argv[2])
await mkdir(root,{recursive:true})
const ff=(args)=> {
 const result=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',...args],{cwd:root,encoding:'utf8',timeout:180000})
 if(result.status!==0)throw Error(result.stderr||'Could not generate the synthetic input')
}
ff(['-f','lavfi','-i','testsrc2=s=640x360:r=24','-t',String(duration),'-c:v','libx264','-preset','ultrafast','-threads','2','master.mp4'])
ff(['-f','lavfi','-i','testsrc2=s=320x180:r=24','-vf','hue=h=90','-t','8','-c:v','libx264','-threads','2','overlay.mp4'])
for(const [file,freq] of [['speech.wav',340],['music.wav',190]]) {
 ff(['-f','lavfi','-i','sine=f='+freq+':r=48000','-t','12',file])
}
await copyFile(process.env.CFA_RENDER_FONT_TE,join(root,'render-font.ttf'))
const clip=(track,startMs,durationMs,assetVersionId,volume,text=null)=>({
 id:track+String(startMs),track,startMs,sourceMs:0,durationMs,assetVersionId,volume,text,transition:'fade',
})
const clips=[]
for(const start of [1000,Math.floor(duration*500),duration*1000-14000]) {
 clips.push(clip('video',start,6000,'overlay',100),
  clip('dialogue',start,9000,'voice',70),clip('music',start,12000,'music',28),
  clip('subtitles',start,7000,null,100,'తెలుగు కథ · CreatorFlowAI'))
}
const began=performance.now()
await mixTimeline(root,clips,new Map([
 ['overlay',{file:'overlay.mp4',image:false}],['voice',{file:'speech.wav',image:false}],['music',{file:'music.wav',image:false}],
]),profile,24,'local-benchmark')
const elapsed=Number(((performance.now()-began)/1000).toFixed(2))
const media=await probeMedia('output.mp4',root)
const artifact=await inspectFile(join(root,'output.mp4'),67108864)
assert.equal(artifact.mime,'video/mp4')
const video=media.streams.find((item)=>item.codec_type==='video')
const files=await Promise.all((await readdir(root)).map((file)=>stat(join(root,file))))
console.log(JSON.stringify({duration:Number(media.format.duration),resolution:[video.width,video.height],fps:video.avg_frame_rate,
 clips:clips.length,renderAndDecodeSeconds:elapsed,inputMasterBytes:(await stat(join(root,'master.mp4'))).size,
 outputBytes:artifact.bytes,checksum:artifact.checksum,temporaryBytes:files.reduce((total,file)=>total+file.size,0),
 verifiedBy:['FFprobe','full decode','SHA-256']},null,2))
