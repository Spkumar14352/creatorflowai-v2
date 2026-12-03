import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Project } from '../studio/data'
import { importSubtitles, serializeSubtitles } from '../production/subtitles'
import type { Clip } from '../production/timeline'
import { requestMediaDownload } from '../production/media'
import { productRows } from './import'

type Studio = 'repurpose' | 'dubbing' | 'promotion' | 'products'
type Product = {id:string; sku:string; name:string; revision:number; details:{description:string; type:string; media?:string[]}}
type Transcript = {id:string; master_id:string; project_id:string; original_id:string|null; language:string; body:string}
type Asset = {id:string; asset_id:string; mime_type:string; version_no:number; media_assets:{name:string}}
type Cut = {key:string; asset:string; offsetMs:number; durationMs:number}
type Variant = {id:string; project_id:string; title:string; plan_hash:string; plan:{inputs:Record<string,unknown>;timeline:Clip[]};
  asset_id:string|null;version_id:string|null;export_id:string|null;checksum:string|null;size_bytes:number|null;
  status:string|null;stage:string|null;carousel_id?:string|null;seo_id?:string|null;seo?:{description?:string}|null;decision:string|null;attempt:number|null;final_approval_id:string|null;
  derivatives?:Record<string,{asset:string;version:string;checksum:string}>}
const titles = {repurpose:'Video Repurposing',dubbing:'Multilingual Dubbing',promotion:'Product Promotion',products:'Product Catalog'}
const blankCut = ():Cut => ({key:crypto.randomUUID(),asset:'',offsetMs:0,durationMs:15000})
const strings = (data:FormData,key:string) => String(data.get(key)??'').trim()

export function VariantStudios({client,brand,projects,studio}:{
  client:SupabaseClient;brand:string;projects:Project[];studio:Studio
}) {
  const [assets,setAssets]=useState<Asset[]>([])
  const [products,setProducts]=useState<Product[]>([])
  const [transcripts,setTranscripts]=useState<Transcript[]>([])
  const [variants,setVariants]=useState<Variant[]>([])
  const [enabled,setEnabled]=useState(false)
  const [project,setProject]=useState('')
  const [selectedProduct,setSelectedProduct]=useState('')
  const [cuts,setCuts]=useState<Cut[]>(()=>[blankCut()])
  const [preview,setPreview]=useState<unknown[]|null>(null)
  const [importFormat,setImportFormat]=useState<'csv'|'json'>('csv')
  const [input,setInput]=useState('')
  const [revision,refresh]=useState(0)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const [video,setVideo]=useState('')
  const request=useRef<{key:string;id:string}|null>(null)
  const chosenProduct=products.find((item)=>item.id===selectedProduct)

  useEffect(()=>{
    const abort=new AbortController()
    void Promise.all([
      client.from('asset_versions').select('id,asset_id,mime_type,version_no,media_assets!inner(name,archived_at)')
        .eq('brand_id',brand).not('verified_at','is',null).is('media_assets.archived_at',null)
        .in('mime_type',['video/mp4','audio/wav','image/png','image/jpeg','image/webp']).limit(150).abortSignal(abort.signal)
        .overrideTypes<Asset[],{merge:false}>(),
      client.from('studio_product_revisions').select('id,sku,name,revision,details').eq('brand_id',brand)
        .order('revision',{ascending:false}).limit(200).abortSignal(abort.signal),
      studio==='dubbing'?client.from('studio_transcript_revisions').select('id,master_id,project_id,original_id,language,body')
        .eq('brand_id',brand).order('created_at',{ascending:false}).limit(100).abortSignal(abort.signal):Promise.resolve({data:[],error:null}),
      studio!=='products'?client.rpc('cfa_studio_status',{p_brand:brand,p_kind:studio}).abortSignal(abort.signal):Promise.resolve({data:null,error:null}),
    ]).then(([media,catalog,language,status])=>{
      if(abort.signal.aborted)return
      if(media.error||catalog.error||language.error||status.error) {setError('Studio records could not be loaded. Verify your role and the staging migration.');return}
      setAssets(media.data)
      setProducts(catalog.data)
      setTranscripts(language.data)
      setVariants(status.data?.variants??[])
      setEnabled(Boolean(status.data?.enabled))
    })
    return ()=>abort.abort()
  },[client,brand,studio,revision])

  async function write(name:string,args:Record<string,unknown>,comment:string) {
    setBusy(true);setError('');setNotice('')
    try{
      const {error}=await client.rpc(name,{p_brand:brand,...args})
      if(error) {
        setError(error.code==='40001'?'An input or product revision changed. Refresh before trying again.':
          error.code==='42501'?'Current workspace, brand or exact-plan approval is required.':
            'The operation was blocked. Check the media, timing, approval and required fields.')
        return
      }
      refresh((value)=>value+1);setNotice(comment)
      if(name==='cfa_product_import')setPreview(null)
    }catch{setError('The request could not be confirmed. Refresh before retrying.')}
    finally{setBusy(false)}
  }

  function prepare(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input=new FormData(event.currentTarget)
    const subtitles=strings(input,'subtitles')
    let cues:Clip[]
    try {cues=subtitles?importSubtitles(subtitles,()=>crypto.randomUUID()):[]}
    catch {setError('Enter valid SRT or WebVTT cues within the output duration.');return}
    const transcript=transcripts.find((item)=>item.id===strings(input,'transcript'))
    const slices=studio==='dubbing'?[]:cuts.map(({asset,offsetMs,durationMs})=>({asset,offsetMs,durationMs}))
    const args={
      p_project:project,p_kind:studio,p_title:strings(input,'title'),p_profile:strings(input,'profile'),p_fit:strings(input,'fit'),
      p_language:transcript?.language??strings(input,'language'),p_duration:studio==='dubbing'?Number(strings(input,'duration')):slices.reduce((sum,cut)=>sum+cut.durationMs,0),
      p_master:transcript?.master_id??null,p_narration:strings(input,'narration')||null,p_slices:slices,p_cues:cues,
      p_product:studio==='promotion'?selectedProduct:null,p_transcript:transcript?.id??null,
      p_script:strings(input,'script'),p_rights:input.has('rights'),
    }
    const key=JSON.stringify({...args,p_cues:subtitles})
    if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()}
    void write('cfa_studio_prepare_variant',{...args,p_request:request.current.id},'Variant saved for exact review.')
  }

  async function download(asset:string,version:string,mode?:'preview') {
    try {
      const url=await requestMediaDownload(client,brand,asset,version,AbortSignal.timeout(10000),mode)
      if(mode)setVideo(url);else window.location.assign(url)
    }catch{setError('This asset is unavailable. Verify your media access.')}
  }

  function saveFile(name:string,body:string) {
    const url=URL.createObjectURL(new Blob([body],{type:'text/plain;charset=utf-8'}))
    const link=document.createElement('a');link.href=url;link.download=name;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }

  const languageSelect=<select className="studio-input" name="language" defaultValue="en"><option value="en">English</option>
    <option value="te">Telugu</option><option value="hi">Hindi</option><option value="ta">Tamil</option></select>
  const mediaOptions=(choices:Asset[])=>choices.map((item)=><option key={item.id} value={item.id}>{item.media_assets.name} · v{item.version_no}</option>)
  const sources=assets.filter((item)=>studio==='promotion'?chosenProduct?.details.media?.includes(item.id):item.mime_type==='video/mp4')
  const updateCut=(key:string,patch:Partial<Cut>)=>setCuts((items)=>items.map((item)=>item.key===key?{...item,...patch}:item))
  return <section className="grid gap-4">
    <h1>{titles[studio]}</h1>
    <nav aria-label="Media and product studios" className="flex flex-wrap gap-2">
      {Object.entries({repurpose:'/repurpose',dubbing:'/dubbing',products:'/products',promotion:'/product-promotion'}).map(([name,path])=>
        <Link key={name} className="studio-secondary" aria-current={name===studio?'page':undefined} to={path}>{titles[name as Studio]}</Link>)}
    </nav>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {studio==='products'?<>
      <ul className="grid gap-2">{products.filter((item,index)=>products.findIndex((row)=>row.sku===item.sku)===index).map((item)=>
        <li key={item.id} className="studio-panel"><strong>{item.name}</strong><p>{item.sku} · Revision {item.revision} · {item.details.type}</p>
          <p>{item.details.description}</p><details><summary>Revision history</summary>
            {products.filter((row)=>row.sku===item.sku).map((row)=><p key={row.id}>{row.revision} · {row.name}</p>)}
          </details></li>)}</ul>
      <form className="studio-panel grid gap-2" onSubmit={(event)=>{
        event.preventDefault()
        const data=new FormData(event.currentTarget)
        const media=data.getAll('media')
        setPreview([{sku:strings(data,'sku'),name:strings(data,'name'),type:strings(data,'type'),description:strings(data,'description'),
          expectedRevision:Number(strings(data,'revision')), ...((media.length)?{media,rights:strings(data,'rights')}:{}),
          ...(strings(data,'price')?{priceMinor:Number(strings(data,'price')),currency:strings(data,'currency')}:{}),
        }])
      }}>
        <h2>Enter product</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>SKU<input className="studio-input" name="sku" required /></label><label>Product name<input className="studio-input" name="name" required /></label>
          <label>Product type<select className="studio-input" name="type"><option value="physical">Physical</option><option value="digital">Digital</option></select></label>
          <label>Expected current revision (0 for new)<input className="studio-input" name="revision" type="number" min={0} defaultValue={0} required /></label>
          <label>Price in minor units<input className="studio-input" name="price" type="number" min={0} /></label>
          <label>Currency<input className="studio-input" name="currency" maxLength={3} /></label>
        </div>
        <label>Product description<textarea className="studio-input w-full" name="description" required /></label>
        <label>Verified product media<select className="studio-input" multiple name="media">{mediaOptions(assets.filter((item)=>item.mime_type!=='audio/wav'))}</select></label>
        <label><input name="rights" value="authorized" type="checkbox" /> I have rights to use the selected product media.</label>
        <button className="studio-primary justify-self-start">Preview product</button>
      </form>
      <form className="studio-panel grid gap-2" onSubmit={(event)=>{
        event.preventDefault();setPreview(null);setError('')
        try{setPreview(productRows(input,importFormat))}catch(failure){setError(failure instanceof Error?failure.message:'Invalid import')}
      }}>
        <h2>Import product records</h2>
        <label>Input format<select className="studio-input" value={importFormat} onChange={(event)=>setImportFormat(event.target.value as 'csv'|'json')}>
          <option value="csv">CSV</option><option value="json">JSON</option></select></label>
        <label>Product records<textarea className="studio-input w-full" maxLength={65536} rows={5} value={input} onChange={(event)=>setInput(event.target.value)} /></label>
        <button className="studio-secondary justify-self-start">Preview import</button>
      </form>
      {preview&&<section className="studio-panel grid gap-2">
        <h2>Review {preview.length} product records</h2>
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(preview,null,2)}</pre>
        <button className="studio-primary justify-self-start" disabled={busy}
          onClick={()=>void write('cfa_product_import',{p_items:preview},'Confirmed import saved.')}>Confirm product import</button>
      </section>}
    </>:<>
      <label>Project<select className="studio-input" value={project} onChange={(event)=>setProject(event.target.value)}>
        <option value="">Choose an existing project</option>{projects.filter((item)=>!item.archived_at).map((item)=><option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      {!enabled&&<p>Render submission requires the existing staging production workspace approval.</p>}
      {studio==='dubbing'&&project&&<form className="studio-panel grid gap-2" onSubmit={(event)=>{
        event.preventDefault()
        const data=new FormData(event.currentTarget)
        const original=transcripts.find((item)=>item.id===strings(data,'original'))
        void write('cfa_studio_save_transcript',{p_project:project,p_master:original?.master_id??strings(data,'master'),
          p_original:original?.id??null,p_language:strings(data,'language'),p_body:strings(data,'body')},'Transcript revision saved.')
      }}>
        <h2>Save original or translated transcript</h2>
        <label>Visual master<select className="studio-input" name="master"><option value="">Choose master for an original transcript</option>{mediaOptions(sources)}</select></label>
        <label>Original transcript<select className="studio-input" name="original"><option value="">Save a new original</option>
          {transcripts.filter((item)=>!item.original_id&&item.project_id===project).map((item)=><option key={item.id} value={item.id}>{item.language} · {item.body.slice(0,60)}</option>)}
        </select></label>
        <label>Transcript language{languageSelect}</label>
        <label>Transcript text<textarea className="studio-input w-full" name="body" maxLength={16000} required /></label>
        <button className="studio-secondary justify-self-start" disabled={busy}>Save transcript</button>
      </form>}
      {project&&<form className="studio-panel grid gap-3" onSubmit={prepare}>
        <h2>Prepare {studio==='promotion'?'campaign video':'video variant'}</h2>
        <label>Variant title<input className="studio-input" name="title" maxLength={160} required /></label>
        <label>Output aspect ratio<select className="studio-input" name="profile"><option value="portrait-720">Portrait 9:16</option>
          <option value="landscape-720">Landscape 16:9</option><option value="square-720">Square 1:1</option></select></label>
        <label>Framing<select className="studio-input" name="fit"><option value="fit">Fit and pad</option><option value="crop">Center crop</option></select></label>
        {studio==='promotion'&&<>
          <label>Product revision<select className="studio-input" value={selectedProduct} required
            onChange={(event)=>{setSelectedProduct(event.target.value);setCuts([blankCut()])}}>
            <option value="">Select product revision</option>{products.map((item)=><option key={item.id} value={item.id}>{item.name} · {item.sku} v{item.revision}</option>)}</select></label>
          <label>Marketing brief and script<textarea className="studio-input w-full" name="script" required /></label>
        </>}
        {studio==='dubbing'?<>
          <label>Translated transcript<select className="studio-input" name="transcript" required><option value="">Select exact translation</option>
            {transcripts.filter((item)=>item.original_id&&item.project_id===project).map((item)=><option key={item.id} value={item.id}>{item.language} · {item.body.slice(0,70)}</option>)}</select></label>
          <label>Full visual master duration in milliseconds<input className="studio-input" name="duration" type="number" min={500} max={90000} required /></label>
        </>:<>
          <label>Output language{languageSelect}</label>
          {cuts.map((cut,index)=><fieldset key={cut.key} className="grid gap-2 sm:grid-cols-3">
            <legend>Clip {index+1}</legend>
            <label>Verified clip source<select className="studio-input" required value={cut.asset}
              onChange={(event)=>updateCut(cut.key,{asset:event.target.value})}><option value="">Select verified asset</option>{mediaOptions(sources)}</select></label>
            <label>Source start in milliseconds<input className="studio-input" type="number" min={0} value={cut.offsetMs}
              onChange={(event)=>updateCut(cut.key,{offsetMs:Number(event.target.value)})} /></label>
            <label>Output length in milliseconds<input className="studio-input" type="number" min={500} max={90000} value={cut.durationMs}
              onChange={(event)=>updateCut(cut.key,{durationMs:Number(event.target.value)})} /></label>
            <div className="flex flex-wrap gap-2 sm:col-span-3">
              {sources.some((asset)=>asset.id===cut.asset&&asset.mime_type==='video/mp4')&&<button type="button" className="studio-secondary"
                onClick={()=>{const asset=sources.find((item)=>item.id===cut.asset);if(asset)void download(asset.asset_id,asset.id,'preview')}}>Preview source</button>}
              {cuts.length>1&&<button type="button" className="studio-secondary" onClick={()=>setCuts((items)=>items.filter((item)=>item.key!==cut.key))}>Remove clip</button>}
            </div>
          </fieldset>)}
          <button type="button" className="studio-secondary justify-self-start" disabled={cuts.length>=11} onClick={()=>setCuts((items)=>[...items,blankCut()])}>Add clip</button>
        </>}
        {video&&<video className="max-h-72 max-w-full" controls src={video} aria-label="Verified source preview" />}
        <label>Replacement WAV narration<select className="studio-input" name="narration" required={studio==='dubbing'}>
          <option value="">{studio==='dubbing'?'Choose narration':'Silent output'}</option>{mediaOptions(assets.filter((asset)=>asset.mime_type==='audio/wav'))}
        </select></label>
        <label>Reviewed subtitles (SRT or WebVTT)<textarea className="studio-input w-full" name="subtitles" rows={5} /></label>
        <label><input type="checkbox" name="rights" required /> I have permission to use these sources and narration, and reviewed the claims and timing.</label>
        <p className="text-sm text-muted">The master audio is replaced. Provide a WAV mix if music or effects should remain in the output.</p>
        <button className="studio-primary justify-self-start" disabled={busy}>Save plan for review</button>
      </form>}
      {variants.filter((item)=>!project||item.project_id===project).map((item)=><article className="studio-panel grid gap-2" key={item.id}>
        <h2>{item.title}</h2>
        <p>{String(item.plan.inputs.language)} · {String(item.plan.inputs.profile)} · {item.stage?.replaceAll('_',' ')??item.decision??'Awaiting plan approval'}</p>
        <details><summary>Exact plan inputs</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(item.plan.inputs,null,2)}</pre></details>
        <div className="flex flex-wrap gap-2">
          <button className="studio-secondary" disabled={busy} onClick={()=>void write('cfa_studio_review_variant',{
            p_plan:item.id,p_hash:item.plan_hash,p_decision:item.decision==='approved'?'revoked':'approved',
          },'Exact plan review recorded.')}>{item.decision==='approved'?'Revoke variant approval':'Approve exact variant'}</button>
          {enabled&&item.decision==='approved'&&(!item.export_id||item.status==='failed')&&<button className="studio-primary"
            disabled={busy||(item.attempt??0)>=3} onClick={()=>void write('cfa_studio_queue_variant',{
              p_plan:item.id,p_hash:item.plan_hash,p_retry:item.status==='failed',
            },'Variant submitted to the existing renderer.')}>{item.export_id?'Retry variant':'Queue variant render'}</button>}
          {item.asset_id&&item.version_id&&<button className="studio-secondary" onClick={()=>void download(item.asset_id!,item.version_id!)}>Download verified MP4</button>}
          {item.checksum&&item.plan.timeline.some((clip)=>clip.track==='subtitles')&&(['srt','vtt'] as const).map((format)=>
            <button key={format} className="studio-secondary" onClick={()=>saveFile('subtitles.'+format,serializeSubtitles(item.plan.timeline,format))}>Download {format.toUpperCase()}</button>)}
          {item.checksum&&Object.entries(item.derivatives??{}).map(([kind,artifact])=><button key={kind} className="studio-secondary"
            onClick={()=>void download(artifact.asset,artifact.version)}>{kind==='thumbnail'?'Download thumbnail':'Download visual master'}</button>)}
          {item.checksum&&<button className="studio-secondary" onClick={()=>saveFile('variant-manifest.json',JSON.stringify({
            export:item.export_id,version:item.version_id,sha256:item.checksum,planSha256:item.plan_hash,derivatives:item.derivatives,
            finalApproval:item.final_approval_id,bytes:item.size_bytes,product:item.plan.inputs.product,language:item.plan.inputs.language,carouselDraft:item.carousel_id,seoRevision:item.seo_id,
          },null,2))}>Download manifest</button>}
        </div>
        {studio==='promotion'&&<div className="flex flex-wrap gap-2">
          <button className="studio-secondary" disabled={busy} onClick={()=>void write('cfa_studio_prepare_campaign',{
            p_plan:item.id,
          },'Campaign workflow draft saved in Agent Manager.')}>Prepare campaign workflow</button>
          <button className="studio-secondary" disabled={busy} onClick={()=>void write('cfa_studio_prepare_marketing',{
            p_plan:item.id,
          },'Saved campaign SEO and available carousel drafts.')}>Prepare marketing assets</button>
          <Link to={'/agents?project='+item.project_id}>Open campaign in Agent Manager</Link>
          {item.carousel_id&&<Link to={'/projects/'+item.project_id+'/creative/carousel?version='+item.carousel_id}>Review and export carousel</Link>}
          {item.seo_id&&<button className="studio-secondary" onClick={()=>saveFile('campaign-caption.txt',item.seo?.description??'')}>Download draft caption</button>}
        </div>}
        {item.checksum&&<><p className="break-all">SHA-256 {item.checksum}</p><Link to="/approvals">{item.final_approval_id?'Final review approved':'Complete final review'}</Link></>}
      </article>)}
      <button className="studio-secondary justify-self-start" onClick={()=>refresh((value)=>value+1)}>Refresh render status</button>
    </>}
  </section>
}
