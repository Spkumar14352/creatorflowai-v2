import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { rename, writeFile } from 'node:fs/promises'
import { overlays, type Clip } from '../src/features/production/timeline.ts'

import { renderFormat } from '../src/features/production/renderProfiles.ts'

const exec = promisify(execFile)
const mediaFormats='mov,mp4,m4a,3gp,3g2,mj2,image2,jpeg_pipe,png_pipe,webp_pipe,wav'
export const maxMasterSeconds = 90
type Source = { file: string; image: boolean }
const seconds = (ms: number) => (ms / 1000).toFixed(3)

async function command(bin: string, args: string[], cwd: string, timeout: number) {
  return exec(bin, args, { cwd, timeout, maxBuffer: 1024 * 1024, windowsHide: true })
}

export async function mediaDuration(file: string, cwd: string) {
  const { stdout } = await command('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file,pipe', '-format_whitelist',mediaFormats, '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', file,
  ], cwd, 15_000)
  const duration = Number(stdout.trim())
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Media duration could not be verified')
  return duration
}

export async function validateImage(file: string, cwd: string) {
  await command('ffmpeg', ['-hide_banner','-loglevel','error','-xerror','-nostdin',
    '-protocol_whitelist','file,pipe','-format_whitelist',mediaFormats,'-threads','1','-i',file,'-frames:v','1','-f','null','-'], cwd, 20_000)
}

export async function mixTimeline(cwd: string, clips: Clip[], sources: Map<string, Source>,
  profile = 'landscape-720', frameRate = 24, mode: 'production' | 'local-benchmark' = 'production', sceneDurationMs?: number, framing: 'fit' | 'crop' = 'fit') {
  const {width,height,fps}=renderFormat(profile,frameRate)
  const geometry=framing==='crop' ? 'scale='+width+':'+height+':force_original_aspect_ratio=increase,crop='+width+':'+height+',setsar=1,fps='+fps : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`
  const fromScenes = sceneDurationMs !== undefined
  const duration = fromScenes ? sceneDurationMs / 1000 : await mediaDuration('master.mp4', cwd)
  if (fromScenes) {
    let cursor=0
    for (const clip of clips) {
      if (clip.track!=='video' || clip.startMs!==cursor || clip.durationMs<100 || clip.transition!=='cut')
        throw new Error('Factory scenes must be contiguous video cuts')
      cursor+=clip.durationMs
    }
    if (!Number.isSafeInteger(sceneDurationMs) || cursor!==sceneDurationMs || cursor<100)
      throw new Error('Factory scene coverage does not match approved duration')
  }
  const extended=mode==='local-benchmark'||profile==='landscape-1080-5m'
  if (duration > (extended?300:maxMasterSeconds) || clips.length > 24) throw new Error('Timeline exceeds renderer limits')
  const args = ['-hide_banner','-loglevel','error','-nostdin','-y','-filter_complex_threads','1']
  const input = (file: string, image?: boolean) => {
    if (image) args.push('-loop','1','-framerate',String(fps))
    args.push('-protocol_whitelist','file,pipe','-format_whitelist',mediaFormats,'-threads','1','-i',file)
  }
  if (fromScenes) args.push('-f','lavfi','-i','color=c=black:s=320x180:r='+fps)
  else input('master.mp4')
  const filters = [`[0:v]${geometry},format=yuv420p[v0]`,
    `anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[a0]`]
  const audio = ['[a0]']
  let visual = '[v0]'
  let inputNumber = 0
  const checked = new Map<string, number>()
  for (const [index, clip] of clips.entries()) {
    const start = seconds(clip.startMs)
    const end = seconds(clip.startMs + clip.durationMs)
    const length = seconds(clip.durationMs)
    const at = seconds(clip.sourceMs)
    if (Number(end) > duration + 0.01) throw new Error('A clip extends past the raw master')
    if (overlays(clip.track)) {
      const content = clip.text?.trim()
      if (!content) throw new Error('Overlay has no text')
      await writeFile(`${cwd}/overlay-${index}.txt`, content)
      continue
    }
    const source = sources.get(clip.assetVersionId ?? '')
    if (!source) throw new Error('Timeline clip source is unavailable')
    if (!source.image) {
      const playable = checked.get(source.file) ?? await mediaDuration(source.file, cwd)
      checked.set(source.file, playable)
      if (clip.sourceMs + clip.durationMs > playable * 1000 + 10) throw new Error('A clip exceeds its source duration')
    }
    input(source.file, source.image)
    inputNumber += 1
    if (clip.track === 'video') {
      const fade = clip.transition === 'fade' ? `,fade=t=in:st=0:d=${Math.min(0.35, Number(length) / 2)}:alpha=1` : ''
      filters.push(`[${inputNumber}:v]trim=start=${at}:duration=${length},setpts=PTS-STARTPTS,${geometry},format=yuva420p${fade},setpts=PTS+${start}/TB[clip${index}]`)
      filters.push(`${visual}[clip${index}]overlay=eof_action=pass:repeatlast=0:enable='gte(t,${start})*lt(t,${end})'[v${index + 1}]`)
      visual = `[v${index + 1}]`
    } else {
      const fade = clip.transition === 'fade' ? `,afade=t=in:st=0:d=${Math.min(0.35, Number(length) / 2)}` : ''
      filters.push(`[${inputNumber}:a]atrim=start=${at}:duration=${length},asetpts=PTS-STARTPTS,volume=${clip.volume / 100}${fade},adelay=${clip.startMs}:all=1[a${index + 1}]`)
      audio.push(`[a${index + 1}]`)
    }
  }

  // Apply text after video sources so subtitle and branding layers remain over the picture.
  for (const [index, clip] of clips.entries()) {
    if (!overlays(clip.track)) continue
    const start = seconds(clip.startMs)
    const end = seconds(clip.startMs + clip.durationMs)
    const y = clip.track === 'branding' ? '32' : clip.track === 'subtitles' ? 'h-th-50' : 'h/2-th/2'
    const x = clip.track === 'branding' ? 'w-tw-32' : '(w-tw)/2'
    filters.push(`${visual}drawtext=fontfile=render-font.ttf:textfile=overlay-${index}.txt:expansion=none:fontcolor=white:fontsize=38:box=1:boxcolor=black@0.55:boxborderw=12:x=${x}:y=${y}:enable='gte(t,${start})*lt(t,${end})'[text${index}]`)
    visual = `[text${index}]`
  }
  filters.push(`${audio.join('')}amix=inputs=${audio.length}:duration=first:normalize=0,alimiter=limit=0.95:latency=1[aout]`)
  await command('ffmpeg', [...args, '-filter_complex', filters.join(';'), '-map', visual, '-map', '[aout]',
    '-t', String(duration), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '2', '-preset','fast',
    '-b:v','440k','-maxrate','500k','-bufsize','500k','-c:a','aac','-b:a','64k','-movflags','+faststart','output.mp4'], cwd, extended?420_000:180_000)
  const output = await probeMedia('output.mp4',cwd)
  const video=output.streams.filter((stream)=>stream.codec_type==='video')
  const audioStreams=output.streams.filter((stream)=>stream.codec_type==='audio')
  const renderedDuration=Number(output.format.duration)
  if(video.length!==1||audioStreams.length!==1||video[0].codec_name!=='h264'||audioStreams[0].codec_name!=='aac'||
    video[0].width!==width||video[0].height!==height||video[0].avg_frame_rate!==fps+'/1'||!Number.isFinite(renderedDuration)) {
    throw new Error('Rendered streams do not match the output profile')
  }
  await command('ffmpeg',['-hide_banner','-loglevel','error','-xerror','-nostdin','-threads','1',
    '-protocol_whitelist','file,pipe','-format_whitelist',mediaFormats,'-i','output.mp4',
    '-map','0:v:0','-map','0:a:0','-f','null','-'],cwd,extended?240_000:120_000)
  if (Math.abs(renderedDuration - duration) > 0.2) throw new Error('Rendered duration did not match the master')
}

export type MediaStream = {
  codec_type:string; codec_name?:string; width?:number; height?:number; avg_frame_rate?:string
  r_frame_rate?:string; bit_rate?:string; sample_rate?:string; channels?:number
  display_aspect_ratio?:string; side_data_list?:{rotation?:number}[]
}

export async function probeMedia(file:string,cwd:string):Promise<{
  streams:MediaStream[]; format:{duration?:string;size?:string;format_name?:string}
}> {
  const {stdout}=await command('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-format_whitelist',mediaFormats,
    '-show_entries','format=duration,size,format_name:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,bit_rate,sample_rate,channels,display_aspect_ratio:stream_side_data=rotation',
    '-of','json',file],cwd,15000)
  const result=JSON.parse(stdout)
  if(!Array.isArray(result.streams)||!result.streams.length||result.streams.length>8||!result.format) {
    throw new Error('Media streams could not be verified')
  }
  return result
}

export async function verifyDecodable(file:string,cwd:string) {
  await command('ffmpeg',['-hide_banner','-loglevel','error','-xerror','-nostdin','-threads','1',
    '-protocol_whitelist','file,pipe','-format_whitelist',mediaFormats,'-i',file,
    '-map','0:v:0?','-map','0:a:0?','-f','null','-'],cwd,120_000)
}

export async function composeFactoryScenes(cwd: string, clips: Clip[], sources: Map<string, Source>,
  profile: string, fps: number, durationMs: number, reuseVerifiedMaster = false, framing: 'fit' | 'crop' = 'fit') {
  const visuals=clips.filter((clip)=>clip.track==='video')
  // Match the approved frame grid before claiming exact slide boundaries.
  if (visuals.some((clip)=>Math.abs(Math.round(clip.startMs*fps/1000)*1000/fps-clip.startMs)>1
    || Math.abs(Math.round(clip.durationMs*fps/1000)*1000/fps-clip.durationMs)>1))
    throw new Error('Factory scene timing must align to the approved frame rate')
  if (!reuseVerifiedMaster) {
    await mixTimeline(cwd,visuals,sources,profile,fps,'production',durationMs,framing)
    await rename(cwd+'/output.mp4',cwd+'/master.mp4')
  }
  await command('ffmpeg',['-hide_banner','-loglevel','error','-y','-nostdin','-protocol_whitelist','file,pipe',
    '-i','master.mp4','-map','0:v:0','-frames:v','1','-threads','1','thumbnail.jpg'],cwd,20000)
  await mixTimeline(cwd,clips.filter((clip)=>clip.track!=='video'),sources,profile,fps)
}
