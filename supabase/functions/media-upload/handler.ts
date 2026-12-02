export const uploadLimit = 8 * 1024 * 1024
const multipartLimit = uploadLimit + 16 * 1024
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

type Mime = 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'audio/wav'
export type MediaUpload = {
  brandId: string
  assetId: string | null
  versionId: string
  name: string
  mime: Mime
  bytes: Uint8Array<ArrayBuffer>
  checksum: string
}

type UploadAccess = {
  authenticate: () => Promise<string | null>
  persist: (actor: string, upload: MediaUpload) => Promise<{ assetId: string; versionId: string }>
}

export class UploadError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 413 | 415
  constructor(status: UploadError['status'], message: string) {
    super(message)
    this.status=status
  }
}

export function detectMime(bytes: Uint8Array, fileBytes = bytes.length, tail = bytes): Mime | null {
  const prefix = (...values: number[]) => values.every((value, index) => bytes[index] === value)
  const has = (offset: number, value: string) => [...value].every((char, index) => bytes[offset + index] === char.charCodeAt(0))
  if (bytes.length < 12) return null
  if (prefix(137, 80, 78, 71, 13, 10, 26, 10) && has(12, 'IHDR')) return 'image/png'
  if (prefix(255, 216, 255) && tail.at(-2) === 255 && tail.at(-1) === 217) return 'image/jpeg'
  if (has(0, 'RIFF') && has(8, 'WEBP')) return 'image/webp'
  if (has(0, 'RIFF') && has(8, 'WAVE')) return 'audio/wav'
  if (has(4, 'ftyp') && new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) >= 16 &&
      new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) <= fileBytes) return 'video/mp4'
  return null
}

export async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function readForm(request: Request) {
  if (!request.headers.get('Content-Type')?.startsWith('multipart/form-data;') || !request.body) {
    throw new UploadError(400, 'A multipart upload is required')
  }
  if (Number(request.headers.get('Content-Length')) > multipartLimit) {
    throw new UploadError(413, 'The file exceeds the 8 MiB upload limit')
  }

  let total = 0
  const parts: Uint8Array<ArrayBuffer>[] = []
  const reader = request.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > multipartLimit) {
        await reader.cancel()
        throw new UploadError(413, 'The file exceeds the 8 MiB upload limit')
      }
      parts.push(value.slice())
    }
  } finally {
    reader.releaseLock()
  }
  try {
    return await new Response(new Blob(parts), {
      headers: { 'Content-Type': request.headers.get('Content-Type')! },
    }).formData()
  } catch {
    throw new UploadError(400, 'Invalid multipart upload')
  }
}

export function createUploadHandler(origins: ReadonlySet<string>, accessFor: (token: string) => UploadAccess) {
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

    try {
      const access = accessFor(token)
      const actor = await access.authenticate()
      if (!actor) return reply(401, { error: 'Sign in required' })
      const form = await readForm(request)
      const brandId = form.get('brandId')
      const assetId = form.get('assetId')
      const versionId = form.get('versionId')
      const file = form.get('file')
      if (typeof brandId !== 'string' || !uuid.test(brandId) ||
          (assetId !== null && (typeof assetId !== 'string' || !uuid.test(assetId))) ||
          typeof versionId !== 'string' || !uuid.test(versionId) ||
          !(file instanceof File) || file.size === 0 || !file.name.trim()) {
        return reply(400, { error: 'A valid asset, upload identifier, and file are required' })
      }
      if (file.size > uploadLimit) return reply(413, { error: 'The file exceeds the 8 MiB upload limit' })
      const bytes = new Uint8Array(await file.arrayBuffer())
      const mime = detectMime(bytes)
      if (!mime) return reply(415, { error: 'Upload a supported JPEG, PNG, WebP, MP4, or WAV file' })
      const saved = await access.persist(actor, {
        brandId, assetId, versionId, name: file.name.trim().slice(0, 120), mime, bytes,
        checksum: await checksum(bytes),
      })
      return reply(201, saved)
    } catch (error) {
      if (error instanceof UploadError) return reply(error.status, { error: error.message })
      return reply(502, { error: 'The upload did not finish. Retry the same file.' })
    }
  }
}
