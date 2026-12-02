import { releaseUserAllowed } from '../_shared/release-access.ts'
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
const server = createClient(supabaseUrl, serviceRoleKey, { auth })
const storage = server.storage.from('cfa-private-media')

Deno.serve(createDownloadHandler(origins, (token) => {
  const caller = createClient(supabaseUrl, anonKey, {
    auth,
    global: { headers: { Authorization: `Bearer ${token}` } },
  })

  return {
    async authenticate() {
      const { data, error } = await caller.auth.getUser(token)
      return !error && !!data.user && await releaseUserAllowed(server,data.user.id)
    },
    async findVerifiedPath({ brandId, assetId, versionId, mode }) {
      const query = caller.from('asset_versions')
        .select('storage_path,metadata,media_assets!inner(archived_at)')
        .eq('brand_id', brandId).eq('asset_id', assetId).eq('id', versionId)
        .is('media_assets.archived_at', null).not('verified_at', 'is', null)
      if (mode === 'proxy' || mode === 'poster') query.eq('mime_type', 'video/mp4')
      const { data, error } = await query.maybeSingle()
      if (error) throw error
      if (!data?.storage_path) return null
      if(mode==='proxy'||mode==='poster'){
        const derived=data.metadata?.derived?.[mode]
        if(data.metadata?.verification!=='decoded'||!derived||!Number.isSafeInteger(derived.bytes)||
          derived.bytes<1||!(/^[a-f0-9]{64}$/).test(derived.checksum))return null
        return data.storage_path.replace(/source\.mp4$/,mode==='proxy'?'proxy.mp4':'poster.png')
      }
      return data.storage_path
    },
    async sign(path, preview) {
      const { data, error } = await storage.createSignedUrl(path, 60, { download: !preview })
      return error ? null : data.signedUrl
    },
  }
}))
