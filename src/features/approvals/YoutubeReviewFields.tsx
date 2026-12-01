import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { privacyLabels, type YoutubeMetadata } from '../publishing/metadata'

export type YoutubeDraft={title:string;description:string;tags:string;category:string;privacy:YoutubeMetadata['privacy'];
  kids:string;synthetic:string}
export const blankYoutube:YoutubeDraft={title:'',description:'',tags:'',category:'',privacy:'private',kids:'',synthetic:''}

export function youtubeMetadata(value:YoutubeDraft):YoutubeMetadata {
  if(!['yes','no'].includes(value.kids)||!['yes','no'].includes(value.synthetic))
    throw new Error('Choose both audience and synthetic-content declarations.')
  return {title:value.title.trim(),description:value.description,tags:value.tags.split(',').map((tag)=>tag.trim()).filter(Boolean),
    category:value.category,privacy:value.privacy,madeForKids:value.kids==='yes',synthetic:value.synthetic==='yes'}
}

type Seo={id:string;version_no:number;content:{title?:string;description?:string;tags?:string}}

export function YoutubeReviewFields({value,onChange,client,brand,project}:{value:YoutubeDraft;onChange:(draft:YoutubeDraft)=>void;
  client:SupabaseClient;brand:string;project:string}) {
  const [packages,setPackages]=useState<Seo[]>([])
  useEffect(()=>{
    if(!project)return
    const controller=new AbortController()
    void client.from('seo_packages').select('id,version_no,content').eq('brand_id',brand).eq('project_id',project)
      .order('version_no',{ascending:false}).limit(20).abortSignal(controller.signal)
      .overrideTypes<Seo[],{merge:false}>().then(({data,error})=>{if(!controller.signal.aborted&&!error)setPackages(data)})
    return()=>controller.abort()
  },[brand,client,project])
  return <fieldset className="grid gap-3 rounded-card border border-line p-3 sm:col-span-2 sm:grid-cols-2">
    <legend className="px-2 font-semibold">YouTube metadata for review</legend>
    <label>Import saved SEO<select value="" onChange={(event)=>{
      const content=packages.find((item)=>item.id===event.target.value)?.content
      if(content)onChange({...value,title:(content.title??'').slice(0,100),description:content.description??'',tags:content.tags??''})
    }}><option value="">Choose a package</option>
      {packages.map((item)=><option key={item.id} value={item.id}>SEO version {item.version_no}</option>)}
    </select></label>
    <label>YouTube title<input required maxLength={100} value={value.title} onChange={(e)=>onChange({...value,title:e.target.value})} /></label>
    <label>YouTube description<textarea rows={4} maxLength={5000} value={value.description}
      onChange={(e)=>onChange({...value,description:e.target.value})} /><span className="text-xs text-muted">
        {new TextEncoder().encode(value.description).length} / 5000 bytes</span></label>
    <label>Tags (comma separated)<input maxLength={500} value={value.tags} onChange={(e)=>onChange({...value,tags:e.target.value})} /></label>
    <label>Category<select required value={value.category} onChange={(e)=>onChange({...value,category:e.target.value})}>
      <option value="">Choose category</option><option value="22">People & Blogs</option><option value="24">Entertainment</option>
      <option value="27">Education</option><option value="28">Science & Technology</option>
    </select></label>
    <label>Privacy<select value={value.privacy} onChange={(e)=>onChange({...value,privacy:e.target.value as YoutubeDraft['privacy']})}>
      {Object.entries(privacyLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>Made for children<select required value={value.kids} onChange={(e)=>onChange({...value,kids:e.target.value})}>
      <option value="">Choose declaration</option><option value="yes">Yes</option><option value="no">No</option></select></label>
    <label>Contains synthetic media<select required value={value.synthetic} onChange={(e)=>onChange({...value,synthetic:e.target.value})}>
      <option value="">Choose disclosure</option><option value="yes">Yes</option><option value="no">No</option></select></label>
  </fieldset>
}
