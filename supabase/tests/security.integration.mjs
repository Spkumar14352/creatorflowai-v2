/* global console,process */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {createRequire} from 'node:module'
const resolve=createRequire(import.meta.url).resolve
const {PGlite}=await import(resolve(process.env.CFA_PGLITE_MODULE||'@electric-sql/pglite'))
const [owner,creator,reviewer,publisher,billing,viewer,other,unconfirmed,operator,auditor,invitee,invitation,conversation,model,price,
 first,second,third,version,privacy]=Array.from({length:20},(_,i)=>'70707070-1111-4111-8111-'+String(i+1).padStart(12,'0'))
const token='a'.repeat(64)
const nextToken='b'.repeat(64)

async function verify(combined) {
 const db=new PGlite()
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, created_at timestamptz default now(), banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create schema storage; create table storage.buckets(id text primary key,name text,public boolean)")
  if(combined)await db.exec(readFileSync('supabase/ALL_PHASES.sql','utf8'))
  for(const file of readdirSync('supabase/migrations').filter((name)=>!combined||/^20261(130|201|202|203)/.test(name)).sort())await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
  const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value
  const role=(name)=>db.exec('set role '+name)
  const identity=(id)=>db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
    [id,JSON.stringify({aal:'aal2',amr:[{method:'totp',timestamp:Math.floor(Date.now()/1000)}]})])
  for(const [i,id] of [owner,creator,reviewer,publisher,billing,viewer,other,unconfirmed,operator,auditor,invitee].entries()){
   await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() end)",
    [id,id===invitee||id===unconfirmed?'invitee@example.test':'fixture-'+i+'@example.test',id!==unconfirmed])
  }
  const onboard=async(actor)=>{
   await identity(actor)
   const brand=await value("select cfa_onboard('Fixture tenant','Brand') as value")
   const workspace=await value('select workspace_id as value from brands where id=$1',[brand])
   return {brand,workspace}
  }
  const {brand,workspace}=await onboard(owner)
  const otherTenant=await onboard(other)
  for(const [id,permission] of [[creator,'creator'],[reviewer,'reviewer'],[publisher,'publisher'],[billing,'billing'],[viewer,'viewer']]){
   await db.query('insert into workspace_members(workspace_id,user_id,role) values($1,$2,$3)',[workspace,id,permission])
   if(permission!=='billing')await db.query('insert into brand_members(workspace_id,brand_id,user_id,role) values($1,$2,$3,$4)',[workspace,brand,id,permission])
  }
  await db.query("insert into platform_admins(user_id,role,active,reason) values($1,'super_admin',true,'Verified isolated operator fixture'),($2,'auditor',true,'Verified isolated auditor fixture')",[operator,auditor])
  const wallet=await value('select id as value from credit_accounts where workspace_id=$1',[workspace])
  await db.query("insert into provider_models(id,provider,model_key,capability,verified_at,enabled,capabilities) values($1,'openai','fixture-no-provider','assistant_text',now(),true,'{\"worker_ready\":true,\"languages\":[\"ta\"]}')",[model])
  await db.query("insert into pricing_rates(id,model_id,rate,unit,verified_at,valid_from) values($1,$2,6,'credit_per_assistant_request',now(),now()-interval '1 day')",[price,model])
  await db.query("insert into credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key) values($1,'grant',30,0,'phase-7a-fixture')",[wallet])
  const marker=(await db.query(readFileSync('supabase/tests/production_preflight.sql','utf8'))).rows
  assert.deepEqual(marker.filter((row)=>row.result==='Missing'||row.result==='Incorrect').map((row)=>row.area),[])
  const inventory=await db.exec(readFileSync('supabase/tests/security_preflight.sql','utf8'))
  assert.ok(inventory.length>=8)
  const exposed=await value("select count(*)::int as value from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and (has_table_privilege('anon',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'SELECT'))")
  assert.equal(exposed,0)
  const definer=(await db.query("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'cfa_%' and p.prosecdef and not (coalesce(p.proconfig,'{}') && array['search_path=\"\"','search_path='])")).rows
  assert.deepEqual(definer,[])
  const anonymous=(await db.query("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'cfa_%' and p.prosecdef and has_function_privilege('anon',p.oid,'EXECUTE')")).rows
  assert.deepEqual(anonymous,[])
  await identity(owner);await role('authenticated')
  const project=await value("select cfa_write_project($1,'create',null,'தமிழ் fixture','short_video',$2) as value",[brand,{description:'Fixture',language:'ta'}])
  await db.query("select cfa_create_conversation($1,$2,$3,'Security fixture')",[brand,project,conversation])
  const limits=(revision,data)=>value('select cfa_set_spend_limits($1,$2,$3) as value',[workspace,revision,data])
  const submit=(id)=>value("select cfa_submit_assistant($1,$2,$3,'Synthetic prompt only','ideas','ta',null,$4,6) as value",[brand,conversation,id,price])
  const balance=()=>value('select cfa_wallet_balance($1) as value',[workspace])
  const invite=(action,key,scope=brand)=>value("select cfa_invitation_manage($1,$2,$3,$4,'invitee@example.test','creator',$5,'creator') as value",[workspace,invitation,action,createHash('sha256').update(key).digest('hex'),scope])
  const accept=(key)=>value('select cfa_invitation_accept($1) as value',[key])
  assert.equal(await limits(0,{per_generation:5,daily:10,monthly:10,per_project:10}),1)
  await assert.rejects(submit(first),{code:'23514'})
  assert.equal((await balance()).available,30)
  assert.equal(await limits(1,{per_generation:8,daily:10,monthly:10,per_project:10}),2)
  await assert.rejects(limits(1,{daily:30}),{code:'40001'})
  const job=await submit(first)
  assert.equal(await submit(first),job)
  await assert.rejects(submit(second),{code:'23514'})
  assert.deepEqual(await balance(),{available:24,reserved:6})
  await db.query('select cfa_cancel_queued_scene($1,$2)',[brand,job])
  assert.deepEqual(await balance(),{available:30,reserved:0})
  assert.ok(await submit(third))
  const deletion=await value('select cfa_deletion_review($1) as value',[workspace])
  assert.equal(deletion.state,'review_required')
  assert.equal(deletion.open_generation_reservations,1)
  assert.ok((await value('select cfa_deletion_review() as value')).owners_to_replace.includes(workspace))
  await assert.rejects(invite('create',token,otherTenant.brand),{code:'22023'})
  assert.equal(await invite('create',token),invitation)
  const invited=(await value('select cfa_invitation_list($1) as value',[workspace]))[0]
  assert.equal(invited.token_hash,undefined)
  await db.exec('reset role')
  await db.query("update workspace_invitations set expires_at=now()-interval '1 minute' where id=$1",[invitation])
  await role('authenticated');await identity(invitee)
  await assert.rejects(accept(token),{code:'42501'})
  await identity(owner)
  assert.equal(await invite('rotate',nextToken),invitation)
  await assert.rejects(db.query('select token_hash from workspace_invitations'),{code:'42501'})
  await identity(other);await assert.rejects(accept(nextToken),{code:'42501'})
  await identity(unconfirmed);await assert.rejects(accept(nextToken),{code:'42501'})
  await identity(invitee);await assert.rejects(accept(token),{code:'42501'})
  assert.equal((await accept(nextToken)).brand,brand)
  await assert.rejects(accept(nextToken),{code:'42501'})
  for(const id of [creator,reviewer,publisher,viewer,invitee]){
   await identity(id)
   assert.equal(await value('select count(*)::int as value from projects where id=$1',[project]),1)
   await assert.rejects(limits(2,{daily:50}),{code:'42501'})
   await assert.rejects(value('select cfa_invitation_list($1) as value',[workspace]),{code:'42501'})
  }
  await identity(billing)
  assert.equal(await value('select count(*)::int as value from projects where id=$1',[project]),0)
  assert.equal(await limits(2,{}),3)
  await identity(other)
  await assert.rejects(value('select cfa_deletion_review($1) as value',[workspace]),{code:'42501'})
  assert.equal(await value('select count(*)::int as value from projects where id=$1',[project]),0)
  await assert.rejects(value('select cfa_wallet_balance($1) as value',[workspace]),{code:'42501'})
  await assert.rejects(value('select cfa_release_observations() as value'),{code:'42501'})
  await identity(operator)
  assert.equal((await value('select cfa_platform_access() as value')).role,'super')
  assert.equal((await value('select cfa_release_observations() as value')).privateStorage,true)
  assert.equal((await value('select cfa_security_readiness() as value'))['Provider vault'],'Browser SELECT denied')
  await assert.rejects(db.query('select * from ai_credentials'),{code:'42501'})
  await identity(auditor)
  assert.equal((await value('select cfa_platform_access() as value')).role,'auditor')
  await assert.rejects(value('select cfa_security_readiness() as value'),{code:'42501'})
  await identity(owner)
  assert.equal((await value('select cfa_personal_export() as value')).projects[0].id,project)
  await value("select cfa_settings_request($1,'account_deletion',null) as value",[privacy])
  await role('service_role')
  for(const finish of [false,true])await db.query("select cfa_ingest_media($1,$2,null,$3,'fixture.png','image','image/png',16,$4,$5)",[owner,brand,version,'1'.repeat(64),finish])
  await assert.rejects(db.query('truncate credit_ledger'),{code:'42501'})
  await role('authenticated')
  await identity(invitee)
  assert.equal(await value('select count(*)::int as value from asset_versions where id=$1',[version]),1)
  await identity(owner)
  await db.query("select cfa_settings_team($1,$2,'remove',null,null)",[workspace,invitee])
  await identity(invitee)
  assert.equal(await value('select count(*)::int as value from asset_versions where id=$1',[version]),0)
  await role('anon')
  await assert.rejects(value('select cfa_personal_export() as value'),{code:'42501'})
  console.log('Security integration passed on '+(combined?'combined + increments':'fresh increments')+' with migration preflight, RPC inventory, invitations, role and media isolation, frozen quotes, cap reservation rollback, release, vault grants and admin separation.')
  return {
   markers:marker.map((row)=>[row.area,row.result]),
   hardenedObjects:inventory.slice(-3).map((result)=>result.rows),
  }
 } finally {await db.close()}
}
try {
 const fresh=await verify(false)
 const combined=await verify(true)
 assert.deepEqual(fresh,combined)
} catch(error) {
 console.error(error.message,error.code??'',error.where??'',error.stack?.split(String.fromCharCode(10)).find((line)=>line.includes('security.integration')))
 process.exitCode=1
}
