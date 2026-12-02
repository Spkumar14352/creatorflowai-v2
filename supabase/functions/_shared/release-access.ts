import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2'

export async function releaseUserAllowed(client: SupabaseClient, actor: string): Promise<boolean> {
  const { data, error } = await client.rpc('cfa_release_user_allowed', { p_user: actor })
  return !error && data === true
}

export async function releaseAllowsTestBilling(client: SupabaseClient, url: string): Promise<boolean> {
  const endpoint = new URL(url)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) return true
  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(endpoint.origin)
  if (!match) return false
  const { data, error } = await client.rpc('cfa_release_identity')
  return !error && data?.environment === 'staging' && data?.projectRef === match[1]
}
