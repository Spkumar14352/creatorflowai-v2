/* global process, console */
import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const resolve = createRequire(import.meta.url).resolve
const { PGlite } = await import(resolve(process.env.CFA_PGLITE_MODULE || '@electric-sql/pglite'))
const ids=Array.from({length:21},(_,n)=>'eeeeeeee-1111-4111-8111-'+String(n+1).padStart(12,'0'))

;(async()=>{
 const db=new PGlite()
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create schema storage; create table storage.buckets(id text primary key,name text,public boolean)")
  await db.exec(readFileSync('supabase/ALL_PHASES.sql','utf8'))
  for(const file of readdirSync('supabase/migrations').filter(name=>/^20261(130|201|202)/.test(name)).sort()){
    await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
  }
  const [owner,reviewer,other,viewer,firstFile,secondFile,firstRequest,secondRequest,firstDecision,secondDecision,comment]=ids
  const get=async(sql,args=[])=>(await db.query(sql,args)).rows[0]
  const identity=(actor)=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor])
  for(const actor of [owner,reviewer,other,viewer]) await db.query('insert into auth.users values ($1)',[actor])
  await identity(owner)
  const brand=(await get("select cfa_onboard('Workspace','Brand') as id")).id
  const workspace=(await get('select workspace_id from brands where id=$1',[brand])).workspace_id
  const project=(await get("select cfa_write_project($1,'create',null,'Video','short_video','{\"description\":\"Test\",\"language\":\"en\"}') as id",[brand])).id
  for(const [actor,role] of [[reviewer,'reviewer'],[viewer,'viewer']]){
    await db.query('insert into workspace_members(workspace_id,user_id,role) values ($1,$2,$3)',[workspace,actor,role])
    await db.query('insert into brand_members(workspace_id,brand_id,user_id,role) values ($1,$2,$3,$4)',[workspace,brand,actor,role])
  }
  const store=async(id,asset,hash)=>{
    for(const done of [false,true])await db.query("select cfa_ingest_media($1,$2,$3,$4,'video.mp4','video','video/mp4',1024,$5,$6)",[owner,brand,asset,id,hash,done])
  }
  await store(firstFile,null,'a'.repeat(64))
  await store(secondFile,firstFile,'b'.repeat(64))
  await db.exec('set role authenticated')
  const timeline=(await get("select cfa_save_timeline($1,$2,null,'en',$3,'[]') as id",[brand,project,firstFile])).id
  const exported=(await get('select cfa_export_raw_master($1,$2,$3) as id',[brand,project,timeline])).id
  assert.equal((await db.query('select * from cfa_reviewers($1)',[brand])).rows.length,2)
  const id = [firstRequest,firstDecision,secondRequest,secondDecision,comment]
  const [planner,publicRequest,publicDecision,publicJob,revokedRequest,revokedDecision,blockedJob,revocation] = ids.slice(13)
  const scopes = ['https://www.googleapis.com/auth/youtube.upload','https://www.googleapis.com/auth/youtube.readonly']
  const secret = 'encrypted fixture'.repeat(3)
  const external = 'UC' + 'a'.repeat(22)
  const metadata = {title:'Approved video',youtube:{title:'Approved video',description:'Exact description',tags:['video'],category:'22',privacy:'private',madeForKids:false,synthetic:false}}
  await db.query('select cfa_request_review($1,$2,$3,null,$4,$5,null,$6)',[brand,id[0],exported,project,reviewer,metadata])
  await identity(reviewer)
  const full={quality:true,language:true,brand:true,metadata:true,rights:true,exactVersion:true}
  await db.query("select cfa_review_decide($1,$2,$3,'approved',$4,null)",[brand,id[0],id[1],full])
  await identity(owner)
  await db.query("select cfa_write_planner($1,$2,'save','Launch','',$3,null,'YouTube','short_video',now(),null,'Asia/Kolkata','planned',0)",[brand,planner,project])
  const options = () => db.query('select * from cfa_publishing_options($1)',[brand])
  await identity(other)
  assert.equal((await options()).rows.length,0)
  await identity(owner)
  assert.equal((await options()).rows.length,1)
  await assert.rejects(db.query('select * from social_credentials_refs'),(e)=>e.code==='42501')
  await assert.rejects(db.query('select cfa_claim_publishing()'),(e)=>e.code==='42501')
  await db.exec("reset role; insert into publishing_provider_config values ('youtube','development_testing',true); set role service_role")
  const hash='a'.repeat(64)
  const begin=(actor)=>db.query('select cfa_oauth_begin($1,$2,null,$3,$4)',[brand,actor,hash,secret])
  await assert.rejects(begin(other),(e)=>e.code==='42501')
  await begin(owner)
  assert.equal((await get('select cfa_oauth_consume($1) as value',[hash])).value.actorId,owner)
  assert.equal((await get('select cfa_oauth_consume($1) as value',[hash])).value,null)
  const connect=(actor,permissions)=>get("select cfa_connect_youtube($1,$2,null,$3,'Test channel',null,$4,now()+interval '1 hour',$5) as id",[brand,actor,external,permissions,secret])
  await assert.rejects(connect(other,scopes),(e)=>e.code==='42501')
  await assert.rejects(connect(owner,scopes.slice(0,1)),(e)=>e.code==='22023')
  const account=(await connect(owner,scopes)).id
  await db.exec('set role authenticated')
  const write=(job,action,consent=true,zone='Asia/Kolkata')=>get("select cfa_write_publishing($1,$2,$3,$4,$5,$8,now()+interval '1 hour',$6,$7) as id",[brand,job,action,id[1],account,zone,consent,planner])
  await identity(viewer)
  await assert.rejects(write(id[2],'draft'),(e)=>e.code==='42501')
  await identity(owner)
  await assert.rejects(write(id[2],'now',false),(e)=>e.code==='42501')
  await assert.rejects(write(id[2],'schedule',true,'Invalid/Zone'),(e)=>e.code==='22023')
  await write(id[2],'draft')
  await assert.rejects(write(id[3],'draft'),(e)=>e.code==='23505')
  await write(id[2],'cancel')
  await write(id[3],'now')
  await db.exec('set role service_role')
  const claim=()=>get('select cfa_claim_publishing() as value')
  const work=(await claim()).value
  assert.equal(work.id,id[3])
  assert.equal((await claim()).value,null)
  const move=(action,value=null,lease=work.lease)=>get('select cfa_publishing_transition($1,$2,$3,$4) as ok',[work.id,lease,action,value])
  await assert.rejects(move('begin',null,null),(e)=>e.code==='42501')
  await assert.rejects(move('confirmed','private'),(e)=>e.code==='22023')
  assert.equal((await move('begin')).ok,true)
  await move('session',secret)
  const progress=(offset,lease=work.lease)=>db.query('select cfa_record_youtube_offset($1,$2,$3)',[work.id,lease,offset])
  await progress(1)
  await assert.rejects(progress(0),(e)=>e.code==='22023')
  await assert.rejects(progress(work.size),(e)=>e.code==='22023')
  await assert.rejects(progress(2,null),(e)=>e.code==='42501')
  assert.equal((await move('before_bytes')).ok,true)
  await move('accepted','abcdefghijk')
  await assert.rejects(move('confirmed','public'),(e)=>e.code==='22023')
  await move('confirmed','private')
  assert.equal((await get('select status from publishing_jobs where id=$1',[work.id])).status,'private_confirmed')
  assert.equal((await get('select status from planner_items where id=$1',[planner])).status,'planned')

  await db.exec("reset role; update publishing_provider_config set readiness='available',private_only=false where platform='youtube'; set role authenticated")
  const approve = async (request,decision,visibility) => {
    await identity(owner)
    await db.query('select cfa_request_review($1,$2,$3,null,$4,$5,null,$6)',[brand,request,exported,project,reviewer,
      {...metadata,youtube:{...metadata.youtube,privacy:visibility}}])
    await identity(reviewer)
    await db.query("select cfa_review_decide($1,$2,$3,'approved',$4,null)",[brand,request,decision,full])
    await identity(owner)
  }
  const attach = async (suffix) => {
    await db.exec('set role service_role')
    const channel=(await get("select cfa_connect_youtube($1,$2,null,$3,'Other channel',null,$4,now()+interval '1 hour',$5) as id",
      [brand,owner,'UC'+suffix.repeat(22),scopes,secret])).id
    await db.exec('set role authenticated')
    return channel
  }

  await approve(publicRequest,publicDecision,'public')
  const publicChannel = await attach('b')
  await db.query("select cfa_write_publishing($1,$2,'now',$3,$4,$5,null,'Asia/Kolkata',true)",[brand,publicJob,publicDecision,publicChannel,planner])
  await db.exec('set role service_role')
  const publicWork=(await claim()).value
  const publicMove=(action,value=null)=>db.query('select cfa_publishing_transition($1,$2,$3,$4)',[publicJob,publicWork.lease,action,value])
  await publicMove('begin')
  await publicMove('session',secret)
  await publicMove('accepted','bcdefghijkl')
  assert.equal((await get('select status from planner_items where id=$1',[planner])).status,'planned')
  await publicMove('confirmed','public')
  assert.equal((await get('select status from planner_items where id=$1',[planner])).status,'published')

  await db.exec('set role authenticated')
  await approve(revokedRequest,revokedDecision,'private')
  const revokedChannel = await attach('c')
  await db.query("select cfa_write_publishing($1,$2,'now',$3,$4,null,null,'Asia/Kolkata',true)",[brand,blockedJob,revokedDecision,revokedChannel])
  await identity(reviewer)
  await db.query("select cfa_review_decide($1,$2,$3,'revoked','{}','Rights changed')",[brand,revokedRequest,revocation])
  await db.exec('set role service_role')
  const blockedWork=(await claim()).value
  assert.equal((await get("select cfa_publishing_transition($1,$2,'begin') as ok",[blockedJob,blockedWork.lease])).ok,false)
  assert.equal((await get('select status from publishing_jobs where id=$1',[blockedJob])).status,'blocked_by_approval')
  assert.equal((await get("select cfa_social_connection_update($1,$2,$3,'disconnect') as ok",[brand,owner,account])).ok,true)
  assert.equal((await get('select count(*)::int as n from social_credentials_refs where social_account_id=$1',[account])).n,0)
  await db.exec('set role authenticated')
  await identity(reviewer)
  await db.query("select cfa_review_decide($1,$2,$3,'revoked','{}','Rights changed')",[brand,id[0],id[4]])
  await identity(owner)
  assert.equal((await options()).rows.length,0)
  console.log('Disposable PostgreSQL passed OAuth replay, scope checks, role and tenant isolation, scheduling, cancellation, claim exclusion, lease checks, private and public confirmation, Planner updates, disconnection, and worker blocking after revocation.')
 } finally {await db.close()}
})().catch((error)=>{console.error(error);process.exitCode=1})
