/* global process, console */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
import { composeFactoryScenes, mixTimeline, probeMedia } from '../../workers/mix.ts'
import { inspectFile } from '../../workers/media-stream.ts'

const font=process.env.CFA_RENDER_FONT_TE
if(!font)throw new Error('Set CFA_RENDER_FONT_TE for Phase 9 media acceptance.')
const root=process.env.CFA_9_EVIDENCE?resolve(process.env.CFA_9_EVIDENCE):await mkdtemp(join(tmpdir(),'cfa-phase9-'))
await mkdir(root,{recursive:true})
const db=new PGlite()
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, created_at timestamptz default now(), banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create schema storage; create table storage.buckets(id text primary key,name text,public boolean)")
  for(const file of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
  const get=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value
  const owner=randomUUID(), stranger=randomUUID()
  const login=async(user)=>{
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user])
    await db.exec('set role authenticated')
  }
  const service=()=>db.exec('reset role; set role service_role')
  for(const actor of [owner,stranger])await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[actor,actor+'@example.test'])
  await login(stranger)
  await get("select cfa_onboard('Other team','Other brand') as value")
  await login(owner)
  const brand=await get("select cfa_onboard('Phase 9 fixture','Synthetic') as value")
  const project=await get("select cfa_write_project($1,'create',null,'Studio variants','short_video',$2) as value",[brand,{description:'Synthetic licensed fixtures',language:'te'}])
  await db.exec("reset role; insert into release_controls(environment,project_ref) values('staging','abcdefghijklmnopqrst')")
  await db.query('insert into factory_production_policy select workspace_id,true from brands where id=$1',[brand])
  await db.exec('update media_render_profiles set enabled=true')
  const ff=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',...args],{cwd:root,stdio:'pipe'})
  ff(['-f','lavfi','-i','testsrc2=s=320x180:r=24','-t','6','-c:v','libx264','-threads','1','source.mp4'])
  for(const [file,colour] of [['product-a.png','red'],['product-b.png','blue']])
    ff(['-f','lavfi','-i','color='+colour+':s=320x180','-frames:v','1','-threads','1',file])
  for(const [file,tone] of [['telugu.wav','440'],['english.wav','600']])
    ff(['-f','lavfi','-i','sine=f='+tone+':r=48000','-t','6','-threads','1',file])
  const ingest=async(id,file)=>{
    const object=await inspectFile(file,8388608)
    const args=[owner,brand,id,file.split('/').at(-1),object.mime.split('/')[0],object.mime,object.bytes,object.checksum]
    await get('select cfa_ingest_media($1,$2,null,$3,$4,$5,$6,$7,$8,false)',args)
    assert.equal((await get('select cfa_ingest_media($1,$2,null,$3,$4,$5,$6,$7,$8,true) as value',args)).verified,true)
    return object
  }
  const fixtures=new Map()
  const add=async(file,image=false)=>{
    const id=randomUUID()
    await ingest(id,join(root,file))
    fixtures.set(id,{file,image})
    return id
  }
  await service()
  const source=await add('source.mp4'), first=await add('product-a.png',true), second=await add('product-b.png',true)
  const te=await add('telugu.wav'), en=await add('english.wav')
  await login(owner)
  const productInput={sku:'DEMO-9',name:'Synthetic product',description:'A synthetic product fixture without marketing claims.',type:'physical',
    priceMinor:49900,currency:'INR',media:[first,second],rights:'authorized',expectedRevision:0}
  const productImport=(item)=>get('select cfa_product_import($1,$2) as value',[brand,JSON.stringify([item])])
  assert.equal(await productImport(productInput),1)
  assert.equal(await productImport(productInput),0)
  await assert.rejects(productImport({...productInput,costPrice:100}),{code:'22023'})
  await assert.rejects(productImport({...productInput,description:'changed with stale revision'}),{code:'40001'})
  const product=await get("select id as value from studio_product_revisions where sku='DEMO-9'")
  const transcript=(original,language,text)=>get('select cfa_studio_save_transcript($1,$2,$3,$4,$5,$6) as value',
    [brand,project,source,original,language,text])
  const original=await transcript(null,'hi','मूल पाठ')
  const enText=await transcript(original,'en','A reviewed sample translation.')
  const teText=await transcript(original,'te','తెలుగు వాక్యం')
  const cue=(text,length)=>[{startMs:0,durationMs:length,text}]
  const sample=[
    {name:'repurpose-portrait',kind:'repurpose',profile:'portrait-720',language:'te',duration:3000,slices:[{asset:source,offsetMs:1000,durationMs:3000}],cues:cue('తెలుగు దృశ్యం',3000)},
    {name:'repurpose-square',fit:'crop',kind:'repurpose',profile:'square-720',language:'en',duration:3000,slices:[{asset:source,offsetMs:2500,durationMs:3000}]},
    {name:'dubbing-english',kind:'dubbing',profile:'landscape-720',language:'en',duration:6000,master:source,narration:en,transcript:enText,cues:cue('A reviewed sample translation.',6000)},
    {name:'dubbing-telugu',kind:'dubbing',profile:'landscape-720',language:'te',duration:6000,master:source,narration:te,transcript:teText,cues:cue('తెలుగు వాక్యం',6000)},
    {name:'product-promotion',kind:'promotion',profile:'portrait-720',language:'te',duration:6000,narration:te,product,script:'Synthetic demonstration, no product claims.',
      slices:[{asset:first,offsetMs:0,durationMs:3000},{asset:second,offsetMs:0,durationMs:3000}],cues:cue('ఉత్పత్తి నమూనా',6000)},
  ]
  const prepare=(item,request=randomUUID(),rights=true)=>get(
    'select cfa_studio_prepare_variant($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) as value',
    [brand,project,request,item.kind,item.name,item.profile,item.language,item.duration,item.master??null,item.narration??null,
     JSON.stringify(item.slices??[]),JSON.stringify(item.cues??[]),item.product??null,item.transcript??null,item.script??null,rights,item.fit??'fit'])
  await assert.rejects(prepare(sample[0],randomUUID(),false),{code:'22023'})
  await assert.rejects(prepare({...sample[0],slices:[{asset:randomUUID(),offsetMs:0,durationMs:3000}]}),{code:'22023'})
  await login(stranger)
  assert.equal(await get('select count(*)::int as value from studio_product_revisions where brand_id=$1',[brand]),0)
  await assert.rejects(prepare(sample[0]),{code:'42501'})
  await login(owner)
  const evidence=[]
  for(const item of sample) {
    const request=randomUUID(), planId=await prepare(item,request)
    assert.equal(await prepare(item,request),planId)
    if(item.kind==='promotion') {
      const marketing=await get('select cfa_studio_prepare_marketing($1,$2) as value',[brand,planId])
      assert.ok(marketing.carousel&&marketing.seo)
      assert.deepEqual(await get('select cfa_studio_prepare_marketing($1,$2) as value',[brand,planId]),marketing)
      const workflow=await get('select cfa_studio_prepare_campaign($1,$2) as value',[brand,planId])
      assert.equal(await get('select cfa_studio_prepare_campaign($1,$2) as value',[brand,planId]),workflow)
      assert.equal(await get('select budget::int as value from workflow_runs where id=$1',[workflow]),0)
    }
    const hash=await get('select plan_hash as value from studio_variant_plans where id=$1',[planId])
    const review=(decision)=>get('select cfa_studio_review_variant($1,$2,$3,$4)',[brand,planId,hash,decision])
    const queue=()=>get('select cfa_studio_queue_variant($1,$2,$3,false) as value',[brand,planId,hash])
    await assert.rejects(queue(),{code:'42501'})
    await review('approved')
    let output=await queue()
    assert.equal(await queue(),output)
    await review('revoked')
    await service()
    const claim=()=>get('select cfa_profile_render_claim(array[$1]::text[]) as value',[item.profile])
    assert.equal(await claim(),null)
    await login(owner)
    await review('approved')
    if(item.name==='repurpose-square') {
      await get('select cfa_profile_render_cancel($1)',[output])
      const prior=output
      output=await get('select cfa_studio_queue_variant($1,$2,$3,true) as value',[brand,planId,hash])
      assert.notEqual(prior,output)
      assert.equal(await queue(),output)
    }
    await service()
    const job=await claim()
    assert.equal(job.exportId,output)
    assert.equal(job.factoryDurationMs,item.duration)
    assert.equal(job.plan.master,item.master??null)
    const step=(stage,file=null)=>get('select cfa_profile_render_update($1,$2,$3,$4)',[output,job.lease,stage,file])
    const out=join(root,item.name);await mkdir(out,{recursive:true})
    await cp(font,join(out,'render-font.ttf'))
    const sources=new Map()
    for(const pin of job.plan.sources){
      const entry=fixtures.get(pin.id)
      if(!entry)throw new Error('Expected pinned fixture source')
      const file=job.plan.master===pin.id?'master.mp4':entry.file
      await cp(join(root,entry.file),join(out,file))
      assert.equal((await inspectFile(join(out,file),8388608)).checksum,pin.checksum)
      sources.set(pin.id,{file,image:entry.image})
    }
    await step('rendering')
    const started=performance.now()
    if(job.plan.sceneDurationMs) {
      await composeFactoryScenes(out,job.plan.clips,sources,item.profile,24,item.duration)
      for(const [kind,file] of [['raw_master','master.mp4'],['thumbnail','thumbnail.jpg']]){
        const version=createHash('md5').update(output+':'+kind).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
        await ingest(version,join(out,file))
        await get('select cfa_factory_register_render_artifact($1,$2,$3,$4)',[output,job.lease,kind,version])
      }
    } else await mixTimeline(out,job.plan.clips,sources,item.profile,24)
    const seconds=Number(((performance.now()-started)/1000).toFixed(2))
    const probe=await probeMedia('output.mp4',out)
    const video=probe.streams.find((stream)=>stream.codec_type==='video')
    const dimensions=item.profile==='portrait-720'?[720,1280]:item.profile==='square-720'?[720,720]:[1280,720]
    assert.deepEqual([video.width,video.height],dimensions)
    assert.equal(Number(probe.format.duration),item.duration/1000)
    assert.ok(probe.streams.some((stream)=>stream.codec_type==='audio'))
    await step('output_verified')
    const object=await ingest(output,join(out,'output.mp4'))
    await step('completed',output)
    await login(owner)
    const reviewId=randomUUID(), approval=randomUUID()
    await get('select cfa_request_review($1,$2,$3,null,$4,$5,null,$6)',[brand,reviewId,output,project,owner,{title:item.name,description:'Synthetic fixture'}])
    await get("select cfa_review_decide($1,$2,$3,'approved',$4,null)",[brand,reviewId,approval,
      {quality:true,language:true,brand:true,metadata:true,rights:true,exactVersion:true}])
    const variant=(await get('select cfa_studio_status($1,$2) as value',[brand,item.kind])).variants.find((row)=>row.id===planId)
    assert.equal(variant.final_approval_id,approval)
    assert.equal(variant.checksum,object.checksum)
    if(job.plan.sceneDurationMs)assert.ok(variant.derivatives.thumbnail.checksum)
    evidence.push({name:item.name,kind:item.kind,output,approval,checksum:object.checksum,bytes:object.bytes,
      duration:item.duration/1000,dimensions,renderAndRegistrationSeconds:seconds})
  }
  await db.exec('reset role')
  assert.equal(await get('select count(*)::int as value from generation_jobs'),0)
  await writeFile(join(root,'manifest.json'),JSON.stringify({environment:'Disposable PGlite and local FFmpeg',evidence},null,2))
  console.log(JSON.stringify(evidence))
} finally {
  await db.close()
  if(!process.env.CFA_9_EVIDENCE)await rm(root,{recursive:true,force:true})
}
