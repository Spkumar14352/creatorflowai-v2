/* global process, console */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
import { mixTimeline, probeMedia } from '../../workers/mix.ts'
import { inspectFile } from '../../workers/media-stream.ts'
import { serializeSubtitles } from '../../src/features/production/subtitles.ts'

const font=process.env.CFA_RENDER_FONT_TE
if(!font)throw new Error('Set CFA_RENDER_FONT_TE for the provider-free integration.')
const root=process.env.CFA_8C_EVIDENCE ? resolve(process.env.CFA_8C_EVIDENCE) : await mkdtemp(join(tmpdir(),'cfa-8c-'))
await mkdir(root,{recursive:true})
const db=new PGlite()
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, created_at timestamptz default now(), banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create schema storage; create table storage.buckets(id text primary key,name text,public boolean)")
  for(const file of readdirSync('supabase/migrations').sort())await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
  const read=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value
  const login=async(user)=>{
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user])
    await db.exec('set role authenticated')
  }
  const service=()=>db.exec('reset role; set role service_role')
  const owner=randomUUID(), outsider=randomUUID()
  for(const user of [owner,outsider])await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[user,user+'@example.test'])
  await login(outsider)
  const foreign=await read("select cfa_onboard('Other team','Other brand') as value")
  await login(owner)
  const brand=await read("select cfa_onboard('Telugu fixture','Shorts') as value")
  const series=await read("select cfa_factory_save_series($1,null,null,'AI Shortcut Telugu','te',6,300,'{}') as value",[brand])
  const vault=await read("select cfa_factory_save_vault($1,null,null,'Synthetic training source','Tutorial','https://example.test/approved',null,'{}','editor_verified') as value",[brand])
  const topic=await read("select cfa_factory_topic($1,$2,'తెలుగు వీడియో','short','Authorized fixture',$3) as value",[brand,series,vault])
  await read("select cfa_factory_review($1,$2,'approved')",[brand,topic])
  const episode=await read('select cfa_factory_episode($1,$2,null) as value',[brand,topic])
  const project=await read('select project_id as value from factory_episodes where id=$1',[episode])
  const workflow=await read('select cfa_factory_workflow($1,$2) as value',[brand,episode])
  const scenes=['తెలుగు కథ','చిన్న వివరణ'].map((narration)=>({key:randomUUID(),description:narration,narration,durationMs:3000}))
  const draft=await read('select cfa_save_blueprint($1,$2,null,$3,false) as value',[brand,project,JSON.stringify(scenes)])
  const board=await read('select cfa_save_blueprint($1,$2,$3,$4,true) as value',[brand,project,draft,JSON.stringify(scenes)])

  const ffmpeg=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',...args],{cwd:root,stdio:'pipe'})
  ffmpeg(['-f','lavfi','-i','color=c=0x263655:s=320x180:r=24','-t','6','-c:v','libx264','-threads','1','master.mp4'])
  ffmpeg(['-f','lavfi','-i','sine=f=440:r=48000','-t','6','narration.wav'])
  await cp(font,join(root,'render-font.ttf'))
  const master=randomUUID(), narration=randomUUID()
  const ingest=async(id,file)=>{
    const object=await inspectFile(join(root,file),8388608)
    const args=[owner,brand,id,file,object.mime.split('/')[0],object.mime,object.bytes,object.checksum]
    await read('select cfa_ingest_media($1,$2,null,$3,$4,$5,$6,$7,$8,false)',args)
    const result=await read('select cfa_ingest_media($1,$2,null,$3,$4,$5,$6,$7,$8,true) as value',args)
    assert.equal(result.verified,true)
    return object
  }
  await service()
  const raw=await ingest(master,'master.mp4')
  await ingest(narration,'narration.wav')
  await login(owner)
  const prepare=(selectedBoard)=>read("select cfa_factory_prepare_production($1,$2,$3,$4,$5,'తెలుగు కథ','portrait-720') as value",[brand,episode,selectedBoard,master,narration])
  await assert.rejects(prepare(draft),{code:'22023'})
  const plan=await prepare(board)
  const hash=await read('select plan_hash as value from factory_production_plans where id=$1',[plan])
  const review=(decision)=>read('select cfa_factory_review_production($1,$2,$3,$4)',[brand,plan,hash,decision])
  const queue=()=>read('select cfa_factory_queue_production($1,$2,$3,false) as value',[brand,plan,hash])
  await assert.rejects(queue(),{code:'42501'})
  await login(outsider)
  await assert.rejects(review('approved'),{code:'42501'})
  assert.equal(await read('select count(*)::int as value from factory_production_plans where brand_id=$1',[foreign]),0)
  await assert.rejects(read('select cfa_factory_production_status($1,$2)',[brand,episode]),{code:'42501'})

  await db.exec("reset role; insert into release_controls(environment,project_ref) values('staging','abcdefghijklmnopqrst')")
  await db.query('insert into factory_production_policy select workspace_id,true from brands where id=$1',[brand])
  await db.exec("update media_render_profiles set enabled=true where id='portrait-720'")
  await login(owner)
  await assert.rejects(queue(),{code:'42501'})
  await review('approved')
  const output=await queue()
  assert.equal(await queue(),output)
  await review('revoked')
  await service()
  const claim=()=>read("select cfa_profile_render_claim(array['portrait-720']) as value")
  assert.equal(await claim(),null)
  await login(owner)
  await assert.rejects(queue(),{code:'42501'})
  await review('approved')
  await service()
  const job=await claim()
  assert.equal(job.exportId,output)
  assert.equal(job.factoryDurationMs,6000)
  assert.ok(job.plan.sources.some((item)=>item.id===master&&item.checksum===raw.checksum))
  assert.deepEqual(job.plan.clips.map((clip)=>clip.track),['subtitles','subtitles','dialogue'])
  const update=(stage,asset=null)=>read('select cfa_profile_render_update($1,$2,$3,$4)',[output,job.lease,stage,asset])
  await update('rendering')
  await mixTimeline(root,job.plan.clips,new Map([[narration,{file:'narration.wav',image:false}]]),job.plan.profile,job.plan.fps)
  const probe=await probeMedia('output.mp4',root)
  assert.equal(Number(probe.format.duration),6)
  assert.ok(probe.streams.some((stream)=>stream.codec_type==='video'&&stream.width===720&&stream.height===1280))
  assert.ok(probe.streams.some((stream)=>stream.codec_type==='audio'))
  const captions=serializeSubtitles(job.plan.clips.filter((clip)=>clip.track==='subtitles'),'srt')
  assert.match(captions,/తెలుగు/)
  await writeFile(join(root,'captions.srt'),captions)
  await update('output_verified')
  const rendered=await ingest(output,'output.mp4')
  await update('completed',output)
  await login(owner)
  const status=await read('select cfa_factory_production_status($1,$2) as value',[brand,episode])
  assert.equal(status.plans[0].status,'verified')
  assert.equal(status.plans[0].checksum,rendered.checksum)
  const finalReview=randomUUID()
  await read("select cfa_request_review($1,$2,$3,null,$4,$5,null,'{\"title\":\"Synthetic Telugu fixture\"}')",[brand,finalReview,output,project,owner])
  assert.equal((await read('select cfa_factory_production_status($1,$2) as value',[brand,episode])).plans[0].final_approval_id,null)
  const approval=randomUUID()
  await read("select cfa_review_decide($1,$2,$3,'approved',$4,null)",[brand,finalReview,approval,
    {quality:true,language:true,brand:true,metadata:true,rights:true,exactVersion:true}])
  assert.equal((await read('select cfa_factory_production_status($1,$2) as value',[brand,episode])).plans[0].final_approval_id,approval)
  await db.exec('reset role')
  assert.equal(await read('select count(*)::int as value from generation_jobs'),0)
  console.log(JSON.stringify({environment:'PGlite database and local FFmpeg with filesystem bytes',
    episode,workflow,plan,export:output,checksum:rendered.checksum,bytes:rendered.bytes,duration:6,
    profile:job.plan.profile,finalReview,approval,output:process.env.CFA_8C_EVIDENCE?join(root,'output.mp4'):'temporary'}))
} finally {
  await db.close()
  if(!process.env.CFA_8C_EVIDENCE)await rm(root,{recursive:true,force:true})
}
