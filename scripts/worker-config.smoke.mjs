import {test} from 'node:test'
import assert from 'node:assert/strict'
import {workerConfiguration} from './worker-config.mjs'

test('default launches zero workers and validates interval and lane names',()=>{
 assert.deepEqual(workerConfiguration({}),[])
 assert.throws(()=>workerConfiguration({CFA_WORKER_LANES:'unknown'}),/Unknown lane/)
 assert.throws(()=>workerConfiguration({CFA_WORKER_LANES:'agents',CFA_WORKER_INTERVAL_AGENTS_MS:'1'}),/interval/)
})
test('provider work requires explicit flags and safely reports missing setting names',()=>{
 const env={CFA_WORKER_LANES:'publishing,agents,publishing',SUPABASE_URL:'https://fixture.test',
   SUPABASE_SERVICE_ROLE_KEY:'fixture-placeholder',CFA_YOUTUBE_ALLOW_NONPRIVATE:'true'}
 const lanes=workerConfiguration(env)
 assert.equal(lanes.length,2)
 assert.ok(lanes[0].missing.includes('CFA_ENABLE_YOUTUBE_WORKER'))
 assert.ok(lanes[0].missing.includes('Private-only publishing policy'))
 assert.ok(lanes[1].missing.includes('CFA_ENABLE_AGENT_WORKER'))
 assert.ok(!JSON.stringify(lanes).includes(env.SUPABASE_SERVICE_ROLE_KEY))
})

test('factory scheduling requires staging and an explicit operator flag', () => {
  const base={CFA_WORKER_LANES:'factory',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
    CFA_EXPECTED_SUPABASE_ORIGIN:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fixture'}
  assert.ok(workerConfiguration(base)[0].missing.includes('CFA_ENABLE_FACTORY_SCHEDULER'))
  assert.ok(workerConfiguration({...base,CFA_ENABLE_FACTORY_SCHEDULER:'true',CFA_RELEASE_ENV:'production'})[0].missing.length)
  assert.deepEqual(workerConfiguration({...base,CFA_ENABLE_FACTORY_SCHEDULER:'true',CFA_RELEASE_ENV:'staging'})[0].missing,[])
})
