import type { Clip } from './timeline'

function timestamp(milliseconds: number, delimiter: ',' | '.') {
  const minutes = Math.floor(milliseconds / 60000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60) + ':' +
    pad(Math.floor(milliseconds / 1000) % 60) + delimiter + String(milliseconds % 1000).padStart(3, '0')
}

export function serializeSubtitles(clips: Clip[], format: 'srt' | 'vtt') {
  const delimiter = format === 'srt' ? ',' : '.'
  const entries = clips.filter((clip) => clip.track === 'subtitles').sort((a,b)=>a.startMs-b.startMs)
  const body = entries.map((clip,index)=> {
    if (!clip.text?.trim() || clip.text.includes('-->') || clip.startMs < 0 || clip.durationMs < 100 ||
        !Number.isSafeInteger(clip.startMs + clip.durationMs)) throw new Error('Invalid subtitle cue')
    const text=clip.text.replace(/\r/g,'').replace(/\n{2,}/g,'\n')
    return (format==='srt'?String(index+1)+'\n':'') + timestamp(clip.startMs,delimiter) + ' --> ' +
      timestamp(clip.startMs+clip.durationMs,delimiter) + '\n' + text.replaceAll('<','&lt;').replaceAll('>','&gt;')
  })
  return (format==='vtt'?'WEBVTT\n\n':'') + body.join('\n\n') + '\n'
}

function readTime(value:string) {
  const parts=/^(?:(\d{2}):)?(\d{2}):(\d{2})[.,](\d{3})$/.exec(value)
  if(!parts||Number(parts[2])>=60||Number(parts[3])>=60)throw new Error('Invalid subtitle timestamp')
  return Number(parts[1]??0)*3600000+Number(parts[2])*60000+Number(parts[3])*1000+Number(parts[4])
}

export function importSubtitles(input:string, nextId:()=>string):Clip[] {
  const normalized=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim()
  if(!normalized||normalized.length>128000)throw new Error('Subtitle file exceeds limits')
  const body=normalized.startsWith('WEBVTT\n')?normalized.slice(7).trimStart():normalized
  const blocks=body.split(/\n[\t ]*\n/).filter(Boolean)
  if(blocks.length>250)throw new Error('Too many subtitle cues')
  const cues=blocks.map((block):Clip=>{
    const lines=block.split('\n')
    const header=lines[0].includes('-->')?0:1
    const times=lines[header]?.split(/\s+-->\s+/)
    if(times?.length!==2)throw new Error('Invalid subtitle timing')
    const startMs=readTime(times[0].trim())
    const durationMs=readTime(times[1].trim())-startMs
    const text=lines.slice(header+1).join('\n').trim()
    if(durationMs<100||text.length<1||text.length>1000||text.includes('-->'))throw new Error('Invalid subtitle text')
    return {id:nextId(),track:'subtitles',assetVersionId:null,text,startMs,sourceMs:0,durationMs,volume:100,transition:'cut'}
  }).sort((a,b)=>a.startMs-b.startMs)
  if(cues.some((cue,index)=>index>0&&cue.startMs<cues[index-1].startMs+cues[index-1].durationMs)) {
    throw new Error('Subtitle cues overlap')
  }
  return cues
}
