import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { assertReleaseIdentity, releaseEnvironment } from './release-environment.mjs'

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const record = (test, result, observed) => console.log(JSON.stringify({
  environment: 'staging', commit, timestamp: new Date().toISOString(), test, result, observed,
}))

let identity
let frontend
try {
  if (process.env.CFA_HOSTED_ACCEPTANCE !== 'read_only' || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error()
  identity = releaseEnvironment(process.env, true)
  frontend = new URL(process.env.CFA_STAGING_FRONTEND_ORIGIN ?? '')
  if (frontend.protocol !== 'https:' || frontend.origin !== process.env.CFA_STAGING_FRONTEND_ORIGIN
    || frontend.hostname === 'localhost' || !frontend.hostname.includes('.')) throw new Error()
} catch {
  record('configuration', 'blocked', 'An authorized staging database, staging frontend and read-only opt-in are required.')
  process.exitCode = 2
}

if (!process.exitCode) {
  try {
    const db = createClient(identity.origin, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    const { data, error } = await db.rpc('cfa_release_identity').abortSignal(AbortSignal.timeout(15000))
    if (error) throw new Error()
    assertReleaseIdentity(identity, data)
    record('database identity', 'passed', 'The database declares the expected staging project.')
  } catch {
    record('database identity', 'failed', 'The staging database identity could not be verified.')
    process.exitCode = 1
  }
  if (!process.exitCode) {
    try {
      const response = await fetch(frontend, { redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error()
      record('frontend response', 'passed', 'The declared origin returned HTML without redirecting.')
    } catch {
      record('frontend response', 'failed', 'The declared origin did not return an HTML success response.')
      process.exitCode = 1
    }
  } else record('frontend response', 'not run', 'Staging database identity must be verified first.')
}
record('authenticated workflow and providers', 'not run', 'Requires an authorized staging operator and end-to-end evidence.')
