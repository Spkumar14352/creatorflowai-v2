/* global process, console */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
import { composeFactoryScenes, mixTimeline, probeMedia } from '../../workers/mix.ts'
import { inspectFile } from '../../workers/media-stream.ts'
import { serializeSubtitles } from '../../src/features/production/subtitles.ts'

const scheduled=process.env.CFA_FACTORY_SCHEDULED==='true'
const multi=scheduled||process.env.CFA_FACTORY_SCENES==='true'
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
  const tick=async()=>{
    await db.exec("reset role; update factory_automation_runs set next_check_at=now(); set role service_role")
    return read('select cfa_factory_coordinate_due() as value')
  }
  let schedule=null, episode, workflow, project
  const vault=await read("select cfa_factory_save_vault($1,null,null,'Synthetic training source','Tutorial','https://example.test/approved',null,$2,'editor_verified') as value",[brand,{collection:'editorial'}])
  if(scheduled) {
    const workspace=await read('select workspace_id as value from brands where id=$1',[brand])
    await db.exec("reset role; insert into release_controls(environment,project_ref) values('staging','abcdefghijklmnopqrst')")
    await db.query('insert into factory_schedule_policy values($1,true)',[workspace])
    await db.query('insert into factory_production_policy values($1,true)',[workspace])
    await db.exec("update media_render_profiles set enabled=true where id='portrait-720'")
    await login(owner)
    await read("select cfa_factory_save_automation($1,$2,0,'provider_free',true,array['short'],1,3,2,'skip',(now() at time zone 'Asia/Kolkata')::date,null)",[brand,series])
    schedule=await read("select cfa_factory_save_schedule($1,$2,'short',array[1,2,3,4,5,6,7]::smallint[],(now() at time zone 'Asia/Kolkata')::time,'Asia/Kolkata',(now() at time zone 'Asia/Kolkata')::date,null,'editorial') as value",[brand,series])
    await read('select cfa_factory_set_schedule($1,$2,true)',[brand,schedule])
    await service()
    assert.equal(await read('select cfa_factory_record_due() as value'),1)
    assert.equal(await read('select cfa_factory_record_due() as value'),0)
    await tick()
    await login(owner)
    const topic=await read('select topic_id as value from factory_occurrences where schedule_id=$1',[schedule])
    assert.ok(topic)
    assert.ok(await read('select expected_at as value from cfa_factory_schedule_forecast($1) where id=$2',[brand,schedule]))
    await read('select cfa_factory_run_today($1,$2)',[brand,schedule])
    assert.equal(await read('select count(*)::int as value from factory_occurrences where schedule_id=$1',[schedule]),1)
    assert.equal(await read('select episode_id as value from factory_automation_runs where schedule_id=$1',[schedule]),null)
    await read("select cfa_factory_review($1,$2,'approved')",[brand,topic])
    await tick()
    await tick()
    await login(owner)
    episode=await read('select episode_id as value from factory_automation_runs where schedule_id=$1',[schedule])
    workflow=await read('select workflow_id as value from factory_automation_runs where schedule_id=$1',[schedule])
    assert.ok(episode&&workflow)
    assert.equal(await read('select cfa_factory_episode($1,$2,null) as value',[brand,topic]),episode)
    project=await read('select project_id as value from factory_episodes where id=$1',[episode])
  } else {
    const topic=await read("select cfa_factory_topic($1,$2,'తెలుగు వీడియో','short','Authorized fixture',$3) as value",[brand,series,vault])
    await read("select cfa_factory_review($1,$2,'approved')",[brand,topic])
    episode=await read('select cfa_factory_episode($1,$2,null) as value',[brand,topic])
    project=await read('select project_id as value from factory_episodes where id=$1',[episode])
    workflow=await read('select cfa_factory_workflow($1,$2) as value',[brand,episode])
  }
  const scenes=(multi?['తెలుగు కథ','చిన్న వివరణ','చివరి దృశ్యం']:['తెలుగు కథ','చిన్న వివరణ']).map((narration)=>({key:randomUUID(),description:narration,narration,durationMs:multi?2000:3000}))
  const draft=await read('select cfa_save_blueprint($1,$2,null,$3,false) as value',[brand,project,JSON.stringify(scenes)])
  const board=await read('select cfa_save_blueprint($1,$2,$3,$4,true) as value',[brand,project,draft,JSON.stringify(scenes)])

  const ffmpeg=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',...args],{cwd:root,stdio:'pipe'})
  if(multi) {
    ffmpeg(['-f','lavfi','-i','color=red:s=320x180','-frames:v','1','-threads','1','first.png'])
    ffmpeg(['-f','lavfi','-i','color=green:s=320x180:r=24','-t','3','-c:v','libx264','-threads','1','second.mp4'])
    ffmpeg(['-f','lavfi','-i','color=blue:s=320x180','-frames:v','1','-threads','1','third.png'])
  } else ffmpeg(['-f','lavfi','-i','color=c=0x263655:s=320x180:r=24','-t','6','-c:v','libx264','-threads','1','master.mp4'])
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
  const visuals=multi?[['first.png',randomUUID()],['second.mp4',randomUUID()],['third.png',randomUUID()]]:[]
  const raw=multi?null:await ingest(master,'master.mp4')
  for(const [file,id] of visuals)await ingest(id,file)
  await ingest(narration,'narration.wav')
  await login(owner)
  const seo=multi?await read("select cfa_save_research($1,$2,null,$3,'తెలుగు వీడియో','te','{}','[]',$4) as value",
    [brand,project,randomUUID(),{title:'తెలుగు వీడియో',description:'Synthetic educational example',tags:'Telugu, demo'}]):null
  const seoId=multi?await read('select id as value from seo_packages where brand_id=$1 and research_brief_id=$2',[brand,seo]):null
  const slots=multi?(await db.query('select scene_id from blueprint_scenes where blueprint_version_id=$1 order by position',[board])).rows:[]
  const attachments=slots.map((slot,i)=>({scene:slot.scene_id,asset:visuals[i][1],offsetMs:i===1?500:0}))
  const prepare=(selectedBoard)=>multi?read("select cfa_factory_prepare_scenes($1,$2,$3,$4,$5,'తెలుగు కథ','portrait-720',$6) as value",
    [brand,episode,selectedBoard,JSON.stringify(attachments),narration,seoId]):read("select cfa_factory_prepare_production($1,$2,$3,$4,$5,'తెలుగు కథ','portrait-720') as value",[brand,episode,selectedBoard,master,narration])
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

  if(!scheduled) {
    await db.exec("reset role; insert into release_controls(environment,project_ref) values('staging','abcdefghijklmnopqrst')")
    await db.query('insert into factory_production_policy select workspace_id,true from brands where id=$1',[brand])
    await db.exec("update media_render_profiles set enabled=true where id='portrait-720'")
  }
  await login(owner)
  await assert.rejects(queue(),{code:'42501'})
  await review('approved')
  let output
  if(scheduled) {
    await tick()
    await login(owner)
    output=await read('select export_id as value from factory_automation_runs where schedule_id=$1',[schedule])
    assert.ok(output)
    await tick()
    await login(owner)
    assert.equal(await read('select export_id as value from factory_automation_runs where schedule_id=$1',[schedule]),output)
  } else output=await queue()
  assert.equal(await queue(),output)
  await review('revoked')
  await service()
  const claim=()=>read("select cfa_profile_render_claim(array['portrait-720']) as value")
  assert.equal(await claim(),null)
  await login(owner)
  await assert.rejects(queue(),{code:'42501'})
  await review('approved')
  if(multi&&!scheduled) {
    await read('select cfa_profile_render_cancel($1)',[output])
    const previous=output
    output=await read('select cfa_factory_queue_production($1,$2,$3,true) as value',[brand,plan,hash])
    assert.notEqual(output,previous)
    assert.equal(await queue(),output)
  }
  if(scheduled) {
    await read('select cfa_factory_set_schedule($1,$2,false)',[brand,schedule])
    await service()
    assert.equal(await claim(),null)
    await login(owner)
    await read('select cfa_factory_set_schedule($1,$2,true)',[brand,schedule])
  }
  await service()
  const job=await claim()
  assert.equal(job.exportId,output)
  assert.equal(job.factoryDurationMs,6000)
  if(multi) {
    assert.equal(job.plan.master,null)
    assert.equal(job.plan.sceneDurationMs,6000)
    assert.equal(job.plan.sources.length,4)
    assert.deepEqual(job.plan.clips.filter((clip)=>clip.track==='video').map((clip)=>clip.startMs),[0,2000,4000])
  } else {
    assert.ok(job.plan.sources.some((item)=>item.id===master&&item.checksum===raw.checksum))
    assert.deepEqual(job.plan.clips.map((clip)=>clip.track),['subtitles','subtitles','dialogue'])
  }
  const update=(stage,asset=null)=>read('select cfa_profile_render_update($1,$2,$3,$4)',[output,job.lease,stage,asset])
  await update('rendering')
  const sources=new Map([[narration,{file:'narration.wav',image:false}]])
  for(const [file,id] of visuals)sources.set(id,{file,image:file.endsWith('.png')})
  if(multi) {
    await composeFactoryScenes(root,job.plan.clips,sources,job.plan.profile,job.plan.fps,job.plan.sceneDurationMs)
    for(const [kind,file] of [['raw_master','master.mp4'],['thumbnail','thumbnail.jpg']]) {
      const id=createHash('md5').update(output+':'+kind).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
      await ingest(id,file)
      await read('select cfa_factory_register_render_artifact($1,$2,$3,$4)',[output,job.lease,kind,id])
    }
    const priorMaster=await inspectFile(join(root,'master.mp4'),8388608)
    await composeFactoryScenes(root,job.plan.clips,sources,job.plan.profile,job.plan.fps,job.plan.sceneDurationMs,true)
    assert.equal((await inspectFile(join(root,'master.mp4'),8388608)).checksum,priorMaster.checksum)
    for(const [time,dominant] of [[1,0],[3,1],[5,2]]) {
      const rgb=execFileSync('ffmpeg',['-v','error','-ss',String(time),'-i','output.mp4','-vf','crop=2:2:360:620',
        '-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'],{cwd:root})
      assert.equal(Math.max(rgb[0],rgb[1],rgb[2]),rgb[dominant])
    }
  } else await mixTimeline(root,job.plan.clips,sources,job.plan.profile,job.plan.fps)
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
  if(multi) {
    assert.equal(status.plans[0].seo.id,seoId)
    assert.deepEqual(Object.keys(status.plans[0].artifacts).sort(),['raw_master','thumbnail'])
    assert.equal(status.plans[0].final_approval_id,null)
  }
  const finalReview=randomUUID()
  await read("select cfa_request_review($1,$2,$3,null,$4,$5,null,'{\"title\":\"Synthetic Telugu fixture\"}')",[brand,finalReview,output,project,owner])
  assert.equal((await read('select cfa_factory_production_status($1,$2) as value',[brand,episode])).plans[0].final_approval_id,null)
  const approval=randomUUID()
  await read("select cfa_review_decide($1,$2,$3,'approved',$4,null)",[brand,finalReview,approval,
    {quality:true,language:true,brand:true,metadata:true,rights:true,exactVersion:true}])
  assert.equal((await read('select cfa_factory_production_status($1,$2) as value',[brand,episode])).plans[0].final_approval_id,approval)
  if(multi) {
    const thumbnailReview=randomUUID()
    await read("select cfa_request_review($1,$2,null,$3,$4,$5,null,$6)",
      [brand,thumbnailReview,status.plans[0].artifacts.thumbnail.version,project,owner,{title:'Synthetic thumbnail'}])
    await read("select cfa_review_decide($1,$2,$3,'approved',$4,null)",[brand,thumbnailReview,randomUUID(),
      {quality:true,language:true,brand:true,metadata:true,rights:true,exactVersion:true}])
  }
  if(scheduled) {
    await tick()
    await login(owner)
    assert.equal(await read('select stage as value from factory_automation_runs where schedule_id=$1',[schedule]),'completed')
  }
  if(scheduled) {
    // Synthetic reporting fixtures only. No account connection or publication request is made.
    await db.exec('reset role')
    const account=randomUUID(), publication=randomUUID(), sync=randomUUID()
    const end=await read("select ((now() at time zone 'America/Los_Angeles')::date-1)::text as value")
    await db.query("insert into social_accounts(id,brand_id,platform,external_account_id,connection_state,verified_at,scopes) values($1,$2,'youtube','fixture','connected',now(),array['https://www.googleapis.com/auth/yt-analytics.readonly'])",[account,brand])
    await db.query("insert into social_credentials_refs(social_account_id,secret_ref) values($1,'synthetic-fixture')",[account])
    await db.query("insert into publishing_jobs(id,brand_id,export_id,approval_id,social_account_id,metadata,status,external_post_id,platform_confirmed_at,idempotency_key) values($1,$2,$3,$4,$5,'{\"privacy\":\"unlisted\"}','published','abcdefghijk',now()-interval '30 days',$1::uuid::text)",
      [publication,brand,output,approval,account])
    await db.query("insert into analytics_sync_jobs(id,brand_id,account_id,state) values($1,$2,$3,'completed')",[sync,brand,account])
    const insertDay=(day)=>db.query("insert into analytics_measurements(brand_id,publishing_job_id,metric,value,unit,period_start,period_end,source,retrieved_at,sync_job_id) values($1,$2,'views',$3,'count',(($4::date-$5::int)::timestamp at time zone 'America/Los_Angeles'),(($4::date-$5::int+1)::timestamp at time zone 'America/Los_Angeles'),'youtube_analytics_daily_v1',now(),$6)",
      [brand,publication,day<7?4:2,end,day,sync])
    for(let day=1;day<=13;day++)await insertDay(day)
    await login(owner)
    const intelligence=()=>read('select cfa_factory_intelligence($1,$2,$3) as value',[brand,series,end])
    assert.deepEqual((await intelligence()).evidence,[])
    await db.exec('reset role')
    await insertDay(0)
    await login(owner)
    const observation=(await intelligence()).evidence[0]
    assert.equal(observation.publication,publication)
    assert.equal(observation.episode,episode)
    assert.equal(observation.export_id,output)
    assert.equal(observation.early,14)
    assert.equal(observation.late,28)
    assert.equal(observation.ids.length,14)
    const suggest=()=>read('select cfa_factory_propose_followup($1,$2,$3,$4) as value',[brand,series,publication,end])
    const followup=await suggest()
    assert.equal(await suggest(),followup)
    await login(outsider)
    await assert.rejects(intelligence(),{code:'42501'})
    await db.exec("reset role; update social_accounts set connection_state='disconnected' where external_account_id='fixture'")
    await login(owner)
    assert.deepEqual((await intelligence()).evidence,[])
    await assert.rejects(read("select cfa_factory_review($1,$2,'approved')",[brand,followup]),{code:'22023'})
    await db.exec("reset role; update social_accounts set connection_state='connected' where external_account_id='fixture'; delete from analytics_measurements;")
    await login(owner)
    assert.deepEqual((await intelligence()).evidence,[])
    await writeFile(join(root,'analytics-fixture.json'),JSON.stringify({synthetic:true,periodEnd:end,observation,followup},null,2))
  }
  const finalPackage=(await read('select cfa_factory_production_status($1,$2) as value',[brand,episode])).plans[0]
  if(multi) {
    assert.equal(finalPackage.artifacts.thumbnail.approved,true)
    assert.ok(finalPackage.sources.length>0)
    assert.ok(finalPackage.seo.content.description)
  }
  await db.exec('reset role')
  assert.equal(await read('select count(*)::int as value from generation_jobs'),0)
  await writeFile(join(root,'manifest.json'),JSON.stringify({export:output,checksum:rendered.checksum,approval,
    planHash:hash,artifacts:finalPackage.artifacts,seo:finalPackage.seo,sources:finalPackage.sources},null,2))
  console.log(JSON.stringify({environment:'PGlite database and local FFmpeg with filesystem bytes',
    mode:scheduled?'scheduled':multi?'scenes':'master',episode,workflow,plan,export:output,checksum:rendered.checksum,bytes:rendered.bytes,duration:6,
    profile:job.plan.profile,finalReview,approval,output:process.env.CFA_8C_EVIDENCE?join(root,'output.mp4'):'temporary'}))
} finally {
  await db.close()
  if(!process.env.CFA_8C_EVIDENCE)await rm(root,{recursive:true,force:true})
}
