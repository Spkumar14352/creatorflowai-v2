import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { createResearchHandler } from './handler.ts'

function required(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing environment variable: ${name}`)
  return value
}

const url = required('SUPABASE_URL')
const key = required('SUPABASE_ANON_KEY')
const origins = new Set(required('CFA_STUDIO_ORIGINS').split(',').map((origin) => origin.trim()).filter(Boolean))

Deno.serve(createResearchHandler(origins, async (token, brand) => {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) return 'signed-out'
  const scope = await client.rpc('cfa_can_read_brand', { target: brand })
  return scope.data === true && !scope.error ? 'allow' : 'forbidden'
}, Deno.env.get('CFA_WIKIMEDIA_USER_AGENT')?.trim()))
