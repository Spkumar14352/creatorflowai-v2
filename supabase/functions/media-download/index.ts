import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { createDownloadHandler } from './handler.ts'

function required(name: string) {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing environment variable: ${name}`)
  return value
}

const supabaseUrl = required('SUPABASE_URL')
const anonKey = required('SUPABASE_ANON_KEY')
const serviceRoleKey = required('SUPABASE_SERVICE_ROLE_KEY')
const origins = new Set(required('CFA_STUDIO_ORIGINS').split(',').map((origin) => origin.trim()).filter(Boolean))
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const storage = createClient(supabaseUrl, serviceRoleKey, { auth }).storage.from('cfa-private-media')

Deno.serve(createDownloadHandler(origins, (token) => {
  const caller = createClient(supabaseUrl, anonKey, {
    auth,
    global: { headers: { Authorization: `Bearer ${token}` } },
  })

  return {
    async authenticate() {
      const { data, error } = await caller.auth.getUser(token)
      return !error && Boolean(data.user)
    },
    async findVerifiedPath({ brandId, assetId, versionId }) {
      const { data, error } = await caller.from('asset_versions')
        .select('storage_path,media_assets!inner(archived_at)')
        .eq('brand_id', brandId).eq('asset_id', assetId).eq('id', versionId)
        .is('media_assets.archived_at', null).not('verified_at', 'is', null).maybeSingle()
      if (error) throw error
      return data?.storage_path ?? null
    },
    async sign(path) {
      const { data, error } = await storage.createSignedUrl(path, 60, { download: true })
      return error ? null : data.signedUrl
    },
  }
}))
