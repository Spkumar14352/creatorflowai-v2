import {readJson} from '../_shared/request-body.ts'
const editions = new Set(['en', 'te', 'hi'])
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export type Citation = { url: string; title: string; snippet: string; retrievedAt: string }
type Access = (token: string, brand: string) => Promise<'allow' | 'signed-out' | 'forbidden'>

function plain(value: unknown, limit: number) {
  return typeof value === 'string'
    ? value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, limit)
    : ''
}

export function createResearchHandler(origins: ReadonlySet<string>, authorize: Access, userAgent?: string, fetcher = fetch) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin')
    const headers = new Headers({ Vary: 'Origin', 'Cache-Control': 'no-store' })
    const respond = (body: object, status = 200) => Response.json(body, { status, headers })
    if (origin && !origins.has(origin)) return respond({ error: 'Origin unavailable' }, 403)
    if (origin) {
      headers.set('Access-Control-Allow-Origin', origin)
      headers.set('Access-Control-Allow-Headers', 'authorization, apikey, x-client-info, content-type')
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') return respond({ error: 'Method unavailable' }, 405)
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return respond({ error: 'Sign in required' }, 401)

    let input: { brandId?: unknown; query?: unknown; language?: unknown } | null
    try { input = await readJson(request,4096) as typeof input }
    catch { return respond({ error: 'Invalid query' }, 400) }
    if (!input || typeof input.brandId !== 'string' || !uuid.test(input.brandId) ||
      typeof input.query !== 'string' || input.query.trim().length < 3 || input.query.length > 180 ||
      typeof input.language !== 'string' || !editions.has(input.language)) {
      return respond({ error: 'Search requires an English, Telugu, or Hindi query of 3 to 180 characters.' }, 400)
    }
    try {
      const access = await authorize(token, input.brandId)
      if (access !== 'allow') return respond({ error: 'Research access denied' }, access === 'signed-out' ? 401 : 403)
      if (!userAgent) return respond({ error: 'Wikimedia discovery is unavailable for this environment.' }, 503)

      const host = `https://${input.language}.wikipedia.org`
      const url = new URL('/w/rest.php/v1/search/page', host)
      url.searchParams.set('q', input.query.trim())
      url.searchParams.set('limit', '8')
      const response = await fetcher(url, {
        headers: { Accept: 'application/json', 'User-Agent': userAgent },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) return respond({ error: 'The research source did not respond successfully.' }, 502)
      const payload = await response.json()
      if (!Array.isArray(payload?.pages)) return respond({ error: 'The research source returned an unsupported response.' }, 502)
      const retrievedAt = new Date().toISOString()
      const citations: Citation[] = []
      for (const page of payload.pages.slice(0, 8)) {
        const title = plain(page?.title, 240)
        if (!title || typeof page.key !== 'string' || !page.key || page.key.length > 300) continue
        citations.push({ title, url: host + '/wiki/' + encodeURIComponent(page.key),
          snippet: plain(page.excerpt, 1000), retrievedAt })
      }
      return respond({ provider: 'Wikimedia', citations })
    } catch {
      return respond({ error: 'Could not reach the research source. Please retry.' }, 502)
    }
  }
}
