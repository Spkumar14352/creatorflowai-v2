import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createReadStream} from 'node:fs'
import {join} from 'node:path'
import {inspectFile} from './media-stream.ts'
import {probeMedia,verifyDecodable} from './mix.ts'

const ffmpeg=promisify(execFile)

async function transcode(cwd:string,input:string,args:string[]) {
  const type=input==='source.mp4'?'mov':'wav'
  await ffmpeg('ffmpeg',['-hide_banner','-loglevel','error','-xerror','-nostdin','-y','-threads','1',
    '-protocol_whitelist','file,pipe','-format_whitelist',type,'-i',input,...args],
  {cwd,timeout:120000,maxBuffer:512*1024,windowsHide:true})
}

export async function makeMediaPreviews(cwd:string,input:'source.mp4'|'source.wav',duration:number,hasAudio:boolean) {
  const derived:Record<string,{checksum:string;bytes:number}>={}
  if(input==='source.mp4'){
    await transcode(cwd,input,['-vf','scale=320:320:force_original_aspect_ratio=decrease','-frames:v','1','-threads','1','poster.png'])
    const poster=await inspectFile(join(cwd,'poster.png'),1048576)
    if(poster.mime!=='image/png')throw new Error('Poster could not be validated')
    derived.poster={checksum:poster.checksum,bytes:poster.bytes}
    // A full-duration proxy is generated only for the bounded short-preview profile.
    if(duration<=60){
      await transcode(cwd,input,['-vf','scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=24',
        '-map','0:v:0','-map','0:a:0?','-c:v','libx264','-pix_fmt','yuv420p','-threads','1','-b:v','170k','-maxrate','190k','-bufsize','190k',
        '-c:a','aac','-b:a','40k','-movflags','+faststart','proxy.mp4'])
      const proxy=await inspectFile(join(cwd,'proxy.mp4'),2097152)
      const info=await probeMedia('proxy.mp4',cwd)
      if(proxy.mime!=='video/mp4'||Math.abs(Number(info.format.duration)-duration)>0.25||
        !info.streams.some((stream)=>stream.codec_type==='video'&&stream.codec_name==='h264')||
        info.streams.some((stream)=>stream.codec_type==='audio')!==hasAudio)throw new Error('Preview could not be verified')
      await verifyDecodable('proxy.mp4',cwd)
      derived.proxy={bytes:proxy.bytes,checksum:proxy.checksum}
    }
  }
  const levels=new Array<number>(64).fill(0)
  if(hasAudio){
    await transcode(cwd,input,['-map','0:a:0','-ar','8000','-ac','1','-f','s16le','waveform.pcm'])
    let samples=0
    const length=Math.max(1,Math.ceil(duration*8000))
    for await(const data of createReadStream(join(cwd,'waveform.pcm'))){
      const chunk=Buffer.from(data)
      if(chunk.length%2)throw new Error('Invalid waveform samples')
      for(let offset=0;offset<chunk.length;offset+=2){
        const bin=Math.min(63,Math.floor(samples++*64/length))
        levels[bin]=Math.max(levels[bin],Math.abs(chunk.readInt16LE(offset))/32768)
      }
    }
  }
  return {derived,waveform:hasAudio?levels.map((level)=>Number(level.toFixed(4))):null}
}
