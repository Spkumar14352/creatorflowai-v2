import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {performance} from 'node:perf_hooks'
import {vault} from '../supabase/functions/_shared/google-publishing.ts'

const box='cfa-readiness-'+randomUUID().slice(0,12)
const scratch=mkdtempSync(join(tmpdir(),'cfa-postgres-'))
const image='postgres:17-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73'
const owner='11111111-1111-4111-8111-111111111111'
const outsider='22222222-2222-4222-8222-222222222222'
const recipient='33333333-3333-4333-8333-333333333333'
const sha=(value)=>createHash('sha256').update(value).digest('hex')
const identity=(id,role='authenticated')=>"select set_config('request.jwt.claim.sub','"+id+"',false); set role "+role+";"
const docker=(args,options={})=>{
 const result=spawnSync('docker',args,{encoding:'utf8',timeout:90000,maxBuffer:4*1024*1024,...options})
 if(result.error||result.status!==0)throw new Error('Disposable PostgreSQL command failed: '+(result.stderr??result.error?.message??'').trim())
 return (result.stdout??'').trim()
}
const exec=(...args)=>docker(['exec',box,...args])
const psql=(sql,db='postgres')=>docker(['exec','-i',box,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],{input:sql})
function race(sql) {
 return new Promise((resolve,reject)=>{
  const child=spawn('docker',['exec','-i',box,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres'],{stdio:['pipe','pipe','pipe']})
  let out='',err=''
  const timeout=setTimeout(()=>{child.kill();reject(Error('PostgreSQL race timed out'))},20000)
  child.stdout.on('data',(chunk)=>{out+=chunk})
  child.stderr.on('data',(chunk)=>{err+=chunk})
  child.once('error',reject)
  child.once('close',(code)=>{clearTimeout(timeout);resolve({code,out:out.trim(),err})})
  child.stdin.end('set lock_timeout=\'10s\'; set statement_timeout=\'15s\'; begin; '+sql+'; select pg_sleep(0.3); commit;')
 })
}
const results=[]
try {
 docker(['run','-d','--name',box,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust',image])
 docker(['exec',box,'sh','-c','for i in $(seq 1 40); do pg_isready -h 127.0.0.1 -U postgres && exit 0; sleep 1; done; exit 1'])
 psql("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now(),banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create table storage.buckets(id text primary key,name text,public boolean);")
 for(const file of readdirSync('supabase/migrations').filter((name)=>name.endsWith('.sql')).sort())psql(readFileSync('supabase/migrations/'+file,'utf8'))
 const preflight=psql(readFileSync('supabase/tests/production_preflight.sql','utf8'))
 assert.doesNotMatch(preflight,/\|(Missing|Incorrect)\|/)
 psql("insert into auth.users(id,email,email_confirmed_at) values ('"+owner+"','owner@example.test',now()),('"+outsider+"','other@example.test',now()),('"+recipient+"','recipient@example.test',now());")
 const tail=(text)=>text.split('\n').at(-1)
 const brand=tail(psql(identity(owner)+" select cfa_onboard('Readiness fixture','Studio');"))
 const workspace=psql("select workspace_id from brands where id='"+brand+"';")
 const project=tail(psql(identity(owner)+" select cfa_write_project('"+brand+"','create',null,'తెలుగు readiness','short_video','{\"description\":\"Synthetic\",\"language\":\"te\"}');"))
 psql("insert into release_controls(environment,project_ref,mode,max_projects_per_workspace) values('staging','abcdefghijklmnopqrst','private_beta',2);")
 const createBetaProject=()=>identity(owner)+" select cfa_write_project('"+brand+"','create',null,'Beta cap fixture','short_video','{\"description\":\"Synthetic\",\"language\":\"en\"}')"
 const betaProjects=await Promise.all([race(createBetaProject()),race(createBetaProject())])
 assert.equal(betaProjects.filter((row)=>row.code===0).length,1)
 assert.match(betaProjects.find((row)=>row.code!==0).err,/Private beta project limit reached/)
 psql("update release_controls set mode='disabled';")
 results.push('concurrent beta project limit')
 const factorySeries=tail(psql(identity(owner)+" select cfa_factory_save_series('"+brand+"',null,null,'Fixture series','te',45,480,'{}');"))
 const factoryTopic=tail(psql(identity(owner)+" select cfa_factory_topic('"+brand+"','"+factorySeries+"','Fixture topic','short','Synthetic',null);"))
 psql(identity(owner)+" select cfa_factory_review('"+brand+"','"+factoryTopic+"','approved');")
 const createEpisode=()=>identity(owner)+" select cfa_factory_episode('"+brand+"','"+factoryTopic+"',null)"
 const episodes=await Promise.all([race(createEpisode()),race(createEpisode())])
 assert.ok(episodes.every((row)=>row.code===0 && row.out))
 assert.equal(episodes[0].out,episodes[1].out)
 assert.equal(psql("select count(*) from factory_episodes where topic_id='"+factoryTopic+"';"),'1')
 results.push('concurrent factory episode idempotency')
 const episodeId=tail(episodes[0].out)
 const episodeProject=psql("select project_id from factory_episodes where id='"+episodeId+"';")
 const boardData=JSON.stringify([{key:randomUUID(),description:'Synthetic scene',narration:'Synthetic narration',durationMs:45000}])
 const storyboardDraft=tail(psql(identity(owner)+" select cfa_save_blueprint('"+brand+"','"+episodeProject+"',null,'"+boardData+"',false);"))
 const storyboard=tail(psql(identity(owner)+" select cfa_save_blueprint('"+brand+"','"+episodeProject+"','"+storyboardDraft+"','"+boardData+"',true);"))
 const master=randomUUID(), narration=randomUUID()
 for(const [id,kind,mime] of [[master,'video','video/mp4'],[narration,'audio','audio/wav']]) {
  const params="'"+owner+"','"+brand+"',null,'"+id+"','Concurrency metadata fixture','"+kind+"','"+mime+"',4096,'"+sha(id)+"'"
  psql("set role service_role; select cfa_ingest_media("+params+",false); select cfa_ingest_media("+params+",true);")
 }
 psql("insert into factory_production_policy values('"+workspace+"',true); update media_render_profiles set enabled=true where id='portrait-720';")
 const production=tail(psql(identity(owner)+" select cfa_factory_prepare_production('"+brand+"','"+episodeId+"','"+storyboard+"','"+master+"','"+narration+"','Fixture script','portrait-720');"))
 const productionHash=psql("select plan_hash from factory_production_plans where id='"+production+"';")
 psql(identity(owner)+" select cfa_factory_review_production('"+brand+"','"+production+"','"+productionHash+"','approved');")
 const startProduction=()=>identity(owner)+" select cfa_factory_queue_production('"+brand+"','"+production+"','"+productionHash+"',false)"
 const dispatch=await Promise.all([race(startProduction()),race(startProduction())])
 assert.ok(dispatch.every((entry)=>entry.code===0 && entry.out))
 assert.equal(dispatch[0].out,dispatch[1].out)
 assert.equal(psql("select count(*) from factory_production_attempts where plan_id='"+production+"';"),'1')
 const claimProduction=()=>race("set role service_role; select cfa_profile_render_claim(array['portrait-720'])")
 const productionClaims=await Promise.all([claimProduction(),claimProduction()])
 assert.ok(productionClaims.every((entry)=>entry.code===0))
 assert.equal(productionClaims.filter((entry)=>entry.out).length,1)
 results.push('concurrent factory render submission and exclusive claim')
 psql("insert into factory_schedule_policy values('"+workspace+"',true)")
 psql(identity(owner)+" select cfa_factory_save_automation('"+brand+"','"+factorySeries+"',0,'assisted',true,array['short'],1,3,2,'skip',current_date,null);")
 psql(identity(owner)+" select cfa_factory_save_vault('"+brand+"',null,null,'Race source','Tutorial','https://example.test/race',null,'{\"collection\":\"race\"}','editor_verified');")
 const scheduled=tail(psql(identity(owner)+" select cfa_factory_save_schedule('"+brand+"','"+factorySeries+"','short',array[1,2,3,4,5,6,7]::smallint[],(now() at time zone 'UTC')::time,'UTC',current_date,null,'race');"))
 psql(identity(owner)+" select cfa_factory_set_schedule('"+brand+"','"+scheduled+"',true);")
 const scans=await Promise.all([race("set role service_role; select cfa_factory_record_due()"),race("set role service_role; select cfa_factory_record_due()")])
 assert.ok(scans.every((entry)=>entry.code===0))
 assert.deepEqual(scans.map((entry)=>entry.out).sort(),['0','1'])
 const scheduledTopic=psql("select topic_id from factory_occurrences where schedule_id='"+scheduled+"';")
 assert.ok(scheduledTopic)
 psql(identity(owner)+" select cfa_factory_review('"+brand+"','"+scheduledTopic+"','approved');")
 const next=()=>race("set role service_role; select cfa_factory_coordinate_due()")
 const coordinators=await Promise.all([next(),next()])
 assert.ok(coordinators.every((entry)=>entry.code===0))
 assert.deepEqual(coordinators.map((entry)=>entry.out).sort(),['0','1'])
 assert.equal(psql("select stage from factory_automation_runs where schedule_id='"+scheduled+"';"),'workflow_prepared')
 assert.equal(psql("select count(*) from factory_episodes where topic_id='"+scheduledTopic+"';"),'1')
 assert.equal(psql("select count(*) from workflow_runs w join factory_automation_runs r on w.id=r.workflow_id where r.schedule_id='"+scheduled+"';"),'1')
 assert.equal(psql("select to_char('2026-11-01 01:30'::timestamp at time zone 'America/Los_Angeles' at time zone 'UTC','HH24:MI');"),'09:30')
 assert.equal(psql("select to_char('2026-03-08 02:30'::timestamp at time zone 'America/Los_Angeles' at time zone 'UTC','HH24:MI');"),'10:30')
 assert.equal(psql("select to_char('2027-01-01 00:15'::timestamp at time zone 'Asia/Kolkata' at time zone 'UTC','YYYY-MM-DD HH24:MI');"),'2026-12-31 18:45')
 results.push('exclusive scheduled occurrence and workflow preparation, with timezone boundary checks')
 const clipInput=JSON.stringify([{asset:master,offsetMs:0,durationMs:3000}])
 const variant=tail(psql(identity(owner)+" select cfa_studio_prepare_variant('"+brand+"','"+project+"','"+randomUUID()
  +"','repurpose','Concurrency clip','portrait-720','te',3000,null,null,'"+clipInput+"','[]',null,null,null,true);"))
 const variantHash=psql("select plan_hash from studio_variant_plans where id='"+variant+"';")
 psql(identity(owner)+" select cfa_studio_review_variant('"+brand+"','"+variant+"','"+variantHash+"','approved');")
 const dispatchVariant=()=>race(identity(owner)+" select cfa_studio_queue_variant('"+brand+"','"+variant+"','"+variantHash+"',false)")
 const variantResults=await Promise.all([dispatchVariant(),dispatchVariant()])
 assert.ok(variantResults.every((entry)=>entry.code===0&&entry.out))
 assert.equal(variantResults[0].out,variantResults[1].out)
 assert.equal(psql("select count(*) from studio_variant_exports where plan_id='"+variant+"';"),'1')
 results.push('concurrent exact Studio variant dispatch')
 const wallet=psql("select id from credit_accounts where workspace_id='"+workspace+"';")
 const conversation=randomUUID()
 const model=randomUUID()
 const price=randomUUID()
 psql("insert into provider_models(id,provider,model_key,capability,verified_at,enabled,capabilities) values('"+model+"','openai','fixture-text','assistant_text',now(),true,'{\"worker_ready\":true,\"languages\":[\"te\"]}');"+
  "insert into pricing_rates(id,model_id,rate,unit,verified_at,valid_from) values('"+price+"','"+model+"',6,'credit_per_assistant_request',now(),now()-interval '1 day');"+
  "insert into credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key) values('"+wallet+"','grant',30,0,'readiness-fixture');")
 psql(identity(owner)+" select cfa_create_conversation('"+brand+"','"+project+"','"+conversation+"','Fixture'); select cfa_set_spend_limits('"+workspace+"',0,'{\"daily\":10}');")
 const reserve=()=>identity(owner)+" select cfa_submit_assistant('"+brand+"','"+conversation+"','"+randomUUID()+"','Synthetic prompt','script','te',null,'"+price+"',6)"
 const reserves=await Promise.all([race(reserve()),race(reserve())])
 assert.equal(reserves.filter((row)=>row.code===0).length,1)
 assert.match(reserves.find((row)=>row.code!==0).err,/credit budget exceeded/)
 const balance=()=>tail(psql(identity(owner)+" select cfa_wallet_balance('"+workspace+"');"))
 assert.deepEqual(JSON.parse(balance()),{available:24,reserved:6})
 results.push('credit reservation atomicity')
 const claims=await Promise.all([race("set role service_role; select cfa_claim_assistant('fixture-text')"),
  race("set role service_role; select cfa_claim_assistant('fixture-text')")])
 const claimed=claims.filter((row)=>row.out).map((row)=>JSON.parse(row.out))
 assert.equal(claimed.length,1)
 psql("set role service_role; select cfa_close_assistant('"+claimed[0].id+"',0,null);")
 results.push('exclusive Assistant job claim')
 const workflow=randomUUID()
 psql(identity(owner)+" select cfa_set_spend_limits('"+workspace+"',1,'{}');"+
  " select cfa_agent_build('"+brand+"','"+project+"','"+workflow+"','short','Fixture',10);")
 const planHash=psql("select plan_hash from workflow_runs where id='"+workflow+"';")
 psql(identity(owner)+" select cfa_agent_control('"+brand+"','"+workflow+"','start','"+planHash+"');")
 const workflowReserve=()=>identity(owner)+" select cfa_submit_workflow_assistant('"+brand+"','"+conversation+"','"+randomUUID()+
  "','Synthetic prompt','script','te',null,'"+price+"',6,'"+workflow+"','"+planHash+"')"
 const workflowRace=await Promise.all([race(workflowReserve()),race(workflowReserve())])
 assert.equal(workflowRace.filter((row)=>row.code===0).length,1)
 assert.match(workflowRace.find((row)=>row.code!==0).err,/Workflow credit ceiling exceeded/)
 results.push('workflow budget reservation atomicity')
 psql("insert into media_upload_policies values ('"+workspace+"',67108864,70254592,140509184);")
 const allocation=()=>"set role service_role; select cfa_large_media_control('"+owner+"','"+brand+"','"+randomUUID()+
  "','initialize','fixture.mp4','video/mp4',10000000)"
 const allocations=await Promise.all([race(allocation()),race(allocation())])
 assert.equal(allocations.filter((row)=>row.code===0).length,1)
 assert.match(allocations.find((row)=>row.code!==0).err,/Storage allocation unavailable/)
 results.push('exclusive workspace upload quota reservation')

 const holder=randomUUID()
 const attempt=(id)=>"set role service_role; select cfa_scheduler_acquire('agents','"+id+"')"
 const slots=await Promise.all([race(attempt(holder)),race(attempt(randomUUID()))])
 assert.deepEqual(slots.map((item)=>item.out).sort(),['f','t'])
 assert.equal(psql("set role service_role; select cfa_scheduler_finish('agents','"+randomUUID()+"','success',1);"),'f')
 results.push('exclusive scheduler lease and wrong-holder denial')
 const token='a'.repeat(64)
 psql(identity(owner)+" select cfa_invitation_manage('"+workspace+"','"+randomUUID()+"','create','"+sha(token)+"','recipient@example.test','viewer',null,null);")
 const invite=()=>identity(recipient)+" select cfa_invitation_accept('"+token+"')"
 const invited=await Promise.all([race(invite()),race(invite())])
 assert.equal(invited.filter((row)=>row.code===0).length,1)
 assert.match(invited.find((row)=>row.code!==0).err,/Invitation unavailable/)
 results.push('single-use concurrent invitation acceptance')
 const webhook=()=> "set role service_role; select cfa_billing_ingest('race-webhook','"+sha('fixture')+"','payment.captured','order_fixture01','pay_fixture01',null)"
 const webhooks=await Promise.all([race(webhook()),race(webhook())])
 assert.ok(webhooks.every((row)=>row.out==='t'))
 assert.equal(psql("select count(*) from billing_webhooks where event_id='race-webhook';"),'1')
 results.push('duplicate webhook replay')
 const catalog=randomUUID()
 const subscription=randomUUID()
 psql("insert into billing_test_config values('test','Synthetic merchant','Synthetic address');"+
  "insert into billing_test_workspaces values('"+workspace+"',true);"+
  "insert into billing_catalog(id,product_key,kind,cycle,version,name,description,amount_minor,tax_minor,credits,state) "+
  "values('"+catalog+"','test_plan','plan','monthly',1,'Fixture','Synthetic',5000,0,20,'offered');"+
  "insert into billing_test_subscription_plans values('"+catalog+"','plan_fixture02',6,true);")
 psql(identity(owner)+" select cfa_test_subscription_request('"+workspace+"','"+catalog+"','"+subscription+"');")
 const from=new Date(Date.now()-86400000).toISOString()
 const to=new Date(Date.now()+86400000).toISOString()
 psql("set role service_role; select cfa_test_subscription_work('"+subscription+"','create');"+
  "select cfa_test_subscription_bind('"+subscription+"','sub_fixture02','plan_fixture02',null);"+
  "select cfa_test_subscription_status('"+subscription+"','sub_fixture02','plan_fixture02','active','"+from+"','"+to+"','"+to+"',now());")
 const renewal=()=> "set role service_role; select cfa_test_subscription_fulfill('"+subscription+
  "','sub_fixture02','plan_fixture02','inv_fixture02','order_fixture02','pay_fixture02',5000,'INR','"+from+"','"+to+"')"
 const renewals=await Promise.all([race(renewal()),race(renewal())])
 assert.deepEqual(renewals.map((row)=>row.out).sort(),['f','t'])
 assert.deepEqual(JSON.parse(balance()),{available:44,reserved:6})
 results.push('exactly-once concurrent subscription fulfillment')

 const asset=randomUUID()
 const bytes=Buffer.alloc(2044)
 bytes.write('RIFF',0);bytes.writeUInt32LE(2036,4);bytes.write('WAVEfmt ',8)
 bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22)
 bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34)
 bytes.write('data',36);bytes.writeUInt32LE(2000,40)
 const checksum=sha(bytes)
 const key=Buffer.alloc(32,19).toString('base64')
 const cipher=await vault(key)
 const wrapped=await cipher.seal('fixture credential','readiness-drill')
 psql("select cfa_ingest_media('"+owner+"','"+brand+"',null,'"+asset+"','fixture.wav','audio','audio/wav',"+bytes.length+",'"+checksum+"',false);"+
  "select cfa_ingest_media('"+owner+"','"+brand+"',null,'"+asset+"','fixture.wav','audio','audio/wav',"+bytes.length+",'"+checksum+"',true);"+
  "insert into ai_credentials(workspace_id,provider,revision,wrapped,key_version,state) values ('"+workspace+"','openai',1,'"+wrapped+"',1,'verified_auth');")
 const media=join(scratch,'private-media-fixture')
 writeFileSync(media,bytes,{mode:0o600})
 const started=performance.now()
 exec('pg_dump','-U','postgres','-Fc','-f','/tmp/fixture.dump','postgres')
 exec('createdb','-U','postgres','restored')
 exec('pg_restore','-U','postgres','--exit-on-error','-d','restored','/tmp/fixture.dump')
 docker(['cp',media,box+':/tmp/private-media-restored'])
 const recovered=exec('sha256sum','/tmp/private-media-restored').split(' ')[0]
 assert.equal(recovered,psql("select checksum from asset_versions where id='"+asset+"';",'restored'))
 assert.equal(await cipher.open(psql("select wrapped from ai_credentials where workspace_id='"+workspace+"';",'restored'),'readiness-drill'),'fixture credential')
 assert.equal(tail(psql(identity(owner)+" select cfa_wallet_balance('"+workspace+"');",'restored')),balance())
 assert.equal(tail(psql(identity(outsider)+" select count(*) from projects where id='"+project+"';",'restored')),'0')
 assert.equal(tail(psql(identity(outsider)+" select count(*) from asset_versions where id='"+asset+"';",'restored')),'0')
 console.log(JSON.stringify({postgres:psql('show server_version;'),races:results,restore:{elapsedSeconds:Number(((performance.now()-started)/1000).toFixed(2)),
  checksumMatch:true,syntheticVaultRecovered:true,walletMatched:true,crossTenantDenied:true}},null,2))
} finally {
 spawnSync('docker',['rm','-f',box],{stdio:'ignore',timeout:10000})
 rmSync(scratch,{recursive:true,force:true})
}
