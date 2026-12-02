import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { overlays, type TimelineDraft } from './timeline'

type Source = { id: string; asset_id: string; mime_type: string; metadata?:{verification?:string; derived?:{proxy?:unknown}} }

function PreviewStream({source,client,brand,offset,volume,playing,onDuration}:{
  source:Source;client:SupabaseClient;brand:string;offset:number;volume:number;playing:boolean;onDuration?:(ms:number)=>void
}) {
  const ref=useRef<HTMLMediaElement|null>(null)
  const [link,setLink]=useState<string|null>(null)
  const [error,setError]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    void client.functions.invoke<{url:string}>('media-download',{body:{
      brandId:brand,assetId:source.asset_id,versionId:source.id,mode:source.metadata?.verification==='decoded'&&source.metadata.derived?.proxy?'proxy':'preview',
    },signal:abort.signal}).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error||!data?.url)setError(true)
      else setLink(data.url)
    })
    return ()=>abort.abort()
  },[client,brand,source.id,source.asset_id,source.metadata])
  useEffect(()=>{
    const media=ref.current
    if(!media||!link)return
    const sync=()=>{
      if(!Number.isFinite(media.duration))return
      if(Math.abs(media.currentTime-offset)>0.2)media.currentTime=Math.min(offset,media.duration)
      media.volume=volume
      if(playing&&media.paused&&offset<media.duration)void media.play().catch(()=>{})
      if(!playing&&!media.paused)media.pause()
    }
    sync()
    media.addEventListener('loadedmetadata',sync)
    return ()=>media.removeEventListener('loadedmetadata',sync)
  },[link,offset,playing,volume])
  if(error)return <span className="absolute left-2 top-2 z-10 rounded bg-black p-2 text-white">Source preview unavailable</span>
  if(!link)return null
  if(source.mime_type.startsWith('image/'))return <img alt="" className="absolute inset-0 h-full w-full object-contain" src={link} />
  if(source.mime_type.startsWith('audio/'))return <audio ref={(el)=>{ref.current=el}} preload="metadata" src={link} />
  return <video ref={(el)=>{ref.current=el}} className="absolute inset-0 h-full w-full bg-black object-contain"
    playsInline muted preload="metadata" src={link} onLoadedMetadata={(event)=>{
      if(Number.isFinite(event.currentTarget.duration))onDuration?.(Math.round(event.currentTarget.duration*1000))
    }} />
}

export function MixedPreview({client,brand,draft,sources,position,setPosition,duration,onMasterDuration}:{
  client:SupabaseClient;brand:string;draft:TimelineDraft;sources:Source[];position:number
  setPosition:(ms:number)=>void;duration:number;onMasterDuration:(selection:{id:string;ms:number})=>void
}) {
  const [playing,setPlaying]=useState(false)
  const [enabled,setEnabled]=useState(false)
  useEffect(()=>{
    if(!playing||position>=duration)return
    const start=performance.now()-position
    const timer=window.setTimeout(()=>setPosition(Math.min(duration,Math.round(performance.now()-start))),50)
    return ()=>window.clearTimeout(timer)
  },[playing,position,setPosition,duration])
  const byId=new Map(sources.map((source)=>[source.id,source]))
  const active=draft.clips.filter((clip)=>position>=clip.startMs&&position<clip.startMs+clip.durationMs)
  const master=byId.get(draft.master)
  const visual=active.findLast((clip)=>clip.track==='video')
  return <section className="grid gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <button className="studio-secondary" onClick={()=>{
        if(!enabled){setEnabled(true);return}
        if(position>=duration)setPosition(0)
        setPlaying(!(playing&&position<duration))
      }}>{!enabled?'Open interactive preview':playing&&position<duration?'Pause preview':'Play preview'}</button>
      {enabled&&<button className="studio-secondary" onClick={()=>{setEnabled(false);setPlaying(false)}}>Close preview</button>}
      <span className="text-sm text-muted">Playhead {(position/1000).toFixed(2)} s</span>
    </div>
    <label>Timeline playhead<input type="range" min={0} max={duration} step={1} value={Math.min(position,duration)}
      onChange={(event)=>setPosition(Number(event.target.value))}/></label>
    {enabled&&<>
      <div className="relative isolate aspect-video overflow-hidden rounded-card bg-black text-white">
        {master&&!visual&&<PreviewStream key={master.id} source={master} client={client} brand={brand}
          offset={position/1000} volume={0} playing={playing&&position<duration} onDuration={(ms)=>onMasterDuration({id:master.id,ms})} />}
        {active.map((clip)=>{
          const source=byId.get(clip.assetVersionId??'')
          return source&&(!visual||clip.track!=='video'||visual.id===clip.id)
            ?<PreviewStream key={clip.id} source={source} client={client} brand={brand}
              offset={(clip.sourceMs+position-clip.startMs)/1000}
              volume={clip.volume/100} playing={playing&&position<duration} />
            :null
        })}
        <div className="pointer-events-none absolute inset-x-4 bottom-3 z-10 grid justify-items-center gap-1 text-center text-sm">
          {active.filter((clip)=>overlays(clip.track)).map((clip)=><span key={clip.id} className="rounded bg-black/80 px-3 py-1">{clip.text}</span>)}
        </div>
      </div>
      <p className="text-sm text-muted">Approximate interactive playback. Browser media support, buffering, overlays and transitions can differ from the verified export.</p>
    </>}
  </section>
}
