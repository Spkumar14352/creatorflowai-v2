import { createClient } from '@supabase/supabase-js'
import { assertReleaseIdentity, releaseEnvironment } from '../scripts/release-environment.mjs'

async function recordPlanningOccurrences() {
  if (process.env.CFA_ENABLE_FACTORY_SCHEDULER !== 'true') throw new Error('Factory scheduler is disabled')
  const identity = releaseEnvironment(process.env, true)
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!identity || !secret) throw new Error('Staging identity is required')

  const client = createClient(identity.origin, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const marker = await client.rpc('cfa_release_identity').abortSignal(AbortSignal.timeout(15000))
  if (marker.error) throw new Error('Staging identity is unavailable')
  assertReleaseIdentity(identity, marker.data)
  const occurrences = await client.rpc('cfa_factory_record_due').abortSignal(AbortSignal.timeout(15000))
  if (occurrences.error || !Number.isInteger(occurrences.data)) throw new Error('Planning scan failed')
  console.log(JSON.stringify({ event: 'factory_occurrences_recorded', count: occurrences.data }))
  if (process.env.CFA_ENABLE_FACTORY_COORDINATOR === 'true') {
    const coordinated=await client.rpc('cfa_factory_coordinate_due').abortSignal(AbortSignal.timeout(15000))
    if(coordinated.error||!Number.isInteger(coordinated.data)) throw new Error('Production coordination failed')
    console.log(JSON.stringify({event:'factory_occurrences_checked',count:coordinated.data}))
  }
}

try { await recordPlanningOccurrences() } catch {
  console.error('Factory planning scan unavailable')
  process.exitCode = 1
}
