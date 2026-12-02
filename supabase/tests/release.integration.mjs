/* global console */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, created_at timestamptz default now(), banned_until timestamptz); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; create schema storage; create table storage.buckets(id text primary key,name text,public boolean)")
  for (const file of readdirSync('supabase/migrations').sort()) {
    await db.exec(readFileSync('supabase/migrations/'+file,'utf8'))
  }
  const [owner, outsider, unverified] = ['1','2','3'].map((suffix) => '70707070-1111-4111-8111-00000000000'+suffix)
  const asUser = async (id) => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
      [id, JSON.stringify({ role: 'authenticated', aal: 'aal1' })])
    await db.exec('set role authenticated')
  }
  for (const id of [owner, outsider, unverified]) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() end)",
      [id,id+'@example.test',id!==unverified])
  }
  const hook = () => db.query('select cfa_release_pre_request()')
  await asUser(owner)
  await hook()
  const { rows: [{ brand }] } = await db.query("select cfa_onboard('Fixture','Brand') as brand")
  await assert.rejects(db.query('select cfa_release_control_summary()'), { code: '42501' })
  await assert.rejects(db.query('select cfa_release_identity()'), { code: '42501' })
  await db.exec("reset role; insert into release_controls(environment,project_ref,mode,max_projects_per_workspace) values('staging','abcdefghijklmnopqrst','private_beta',1)")
  for (const id of [owner, unverified]) {
    await db.query("insert into release_beta_testers(user_id,expires_at) values($1,now()+interval '1 day')",[id])
  }
  await asUser(outsider)
  await assert.rejects(hook(), { code: '42501' })
  await asUser(unverified)
  await assert.rejects(hook(), { code: '42501' })
  await asUser(owner)
  await hook()
  await assert.rejects(db.query('select * from release_beta_testers'), { code: '42501' })
  const create = () => db.query("select cfa_write_project($1,'create',null,'Fixture','short_video',$2) as id",[brand,{description:'Synthetic fixture',language:'en'}])
  const { rows: [{ id }] } = await create()
  await assert.rejects(create(), { code: '23514' })
  await db.exec('reset role')
  await db.query('update projects set archived_at=now() where id=$1',[id])
  await asUser(owner)
  await create()
  await db.exec('reset role')
  await assert.rejects(db.query('update projects set archived_at=null where id=$1',[id]), { code: '23514' })
  await db.query("update release_beta_testers set approved_at=now()-interval '2 day',expires_at=now()-interval '1 day' where user_id=$1",[owner])
  await asUser(owner)
  await assert.rejects(hook(), { code: '42501' })
  await db.exec('reset role')
  await db.query("update release_beta_testers set expires_at=now()+interval '1 day',revoked_at=now() where user_id=$1",[owner])
  await asUser(owner)
  await assert.rejects(hook(), { code: '42501' })
  await db.exec("reset role; update release_controls set mode='disabled'")
  await asUser(outsider)
  await hook()
  await db.exec('reset role; set role service_role')
  assert.equal((await db.query("select cfa_release_identity()->>'environment' as environment")).rows[0].environment,'staging')
  console.log('Release controls passed: inactive compatibility, verified allowlist, expiry, revocation, quotas and role separation.')
} finally {
  await db.close()
}
