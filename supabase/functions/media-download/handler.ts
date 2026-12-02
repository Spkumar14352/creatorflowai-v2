import {readJson} from '../_shared/request-body.ts'
type VersionRequest = { brandId: string; assetId: string; versionId: string; mode?: 'preview' | 'proxy' | 'poster' }
type DownloadAccess = {
  authenticate: () => Promise<boolean>
  findVerifiedPath: (request: VersionRequest) => Promise<string | null>
  sign: (path: string, preview: boolean) => Promise<string | null>
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function isVersionRequest(value: unknown): value is VersionRequest {
  if (!value || typeof value !== 'object') return false
  return ['brandId', 'assetId', 'versionId'].every((key) => {
    const item = (value as Record<string, unknown>)[key]
    return typeof item === 'string' && uuid.test(item)
  }) && (!('mode' in value) || ['preview','proxy','poster'].includes(String(value.mode)))
}

export function createDownloadHandler(origins: ReadonlySet<string>, accessFor: (token: string) => DownloadAccess) {
  return async (request: Request): Promise<Response> => {
    const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' })
    const origin = request.headers.get('Origin')
    const reply = (status: number, body: object) => Response.json(body, { status, headers })
    if (origin) {
      if (!origins.has(origin)) return reply(403, { error: 'Origin is not allowed' })
      headers.set('Access-Control-Allow-Origin', origin)
      headers.set('Access-Control-Allow-Headers', 'authorization, apikey, x-client-info, content-type')
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' })

    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return reply(401, { error: 'Sign in required' })

    let input: unknown
    try { input = await readJson(request,2048) }
    catch { return reply(400, { error: 'Invalid request' }) }
    if (!isVersionRequest(input)) return reply(400, { error: 'Invalid request' })

    try {
      const access = accessFor(token)
      if (!await access.authenticate()) return reply(401, { error: 'Sign in required' })
      const { brandId, assetId, versionId, mode } = input
      const path = await access.findVerifiedPath({ brandId, assetId, versionId, ...(mode && { mode }) })
      const prefix=[brandId,assetId,versionId].map((part)=>part.toLowerCase()).join('/')+'/'
      const allowed=mode==='proxy'?/^proxy\.mp4$/:mode==='poster'?/^poster\.png$/:/^source\.(mp4|wav|png|jpe?g|webp)$/
      if (!path || !path.startsWith(prefix) || !allowed.test(path.slice(prefix.length)))
        return reply(404, { error: 'Media version is unavailable' })
      const url = await access.sign(path, mode !== undefined)
      return url ? reply(200, { url }) : reply(502, { error: 'Could not sign the download' })
    } catch {
      return reply(502, { error: 'Could not authorize the download' })
    }
  }
}
