import { releaseUserAllowed } from '../_shared/release-access.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { checksum, createUploadHandler, UploadError } from './handler.ts'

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

type Reservation = { assetId: string; versionId: string; path: string; verified: boolean }

Deno.serve(createUploadHandler(origins, (token) => {
  const caller = createClient(supabaseUrl, anonKey, { auth })
  return {
    async authenticate() {
      const { data, error } = await caller.auth.getUser(token)
      return !error && data.user && await releaseUserAllowed(server,data.user.id) ? data.user.id : null
    },
    async persist(actor, upload) {
      async function save(finalize: boolean) {
        const { data, error } = await server.rpc('cfa_ingest_media', {
          p_actor: actor, p_brand_id: upload.brandId, p_asset_id: upload.assetId,
          p_version_id: upload.versionId, p_name: upload.name, p_category: upload.mime.split('/')[0],
          p_mime_type: upload.mime, p_size: upload.bytes.length, p_checksum: upload.checksum,
          p_finalize: finalize,
        })
        if (error?.code === '42501') throw new UploadError(403, 'Your brand role does not allow uploads')
        if (error?.code === 'P0002') throw new UploadError(404, 'The asset is unavailable or has a different media category')
        if (error?.code === '23505') throw new UploadError(409, 'This upload identifier is already in use')
        if (error || !data) throw new Error('Could not record the upload')
        return data as Reservation
      }

      const version = await save(false)
      if (!version.verified) {
        const { error } = await storage.upload(version.path, upload.bytes, { contentType: upload.mime, upsert: false })
        if (error) {
          // A prior request may have stored the bytes before its response was lost.
          const stored = await storage.download(version.path)
          if (stored.error || !stored.data || stored.data.size !== upload.bytes.length ||
              await checksum(new Uint8Array(await stored.data.arrayBuffer())) !== upload.checksum) throw error
        }
        await save(true)
      }
      return { assetId: version.assetId, versionId: version.versionId }
    },
  }
}))
