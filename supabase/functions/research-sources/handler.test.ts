import { describe, expect, it, vi } from 'vitest'
import { createResearchHandler } from './handler'

const origin = 'https://studio.example'
const brandId = '1f6e7a2e-e6a0-4d2f-a440-9354687121c9'
function request(language = 'te', query = 'Cities & history', token = true) {
  return new Request('https://project.example/functions/v1/research-sources', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type':'application/json', ...(token && { Authorization: 'Bearer fixture' }) },
    body: JSON.stringify({ brandId, language, query }),
  })
}

describe('Wikimedia discovery adapter', () => {
  it('requires a user session and brand authorization before network access', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const handler = createResearchHandler(new Set([origin]), async () => 'forbidden', 'fixture', fetcher)
    expect((await handler(request('te', 'Cities', false))).status).toBe(401)
    expect((await handler(request())).status).toBe(403)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('does not make the provider call without opt-in configuration or with an unknown edition', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const handler = createResearchHandler(new Set([origin]), async () => 'allow', undefined, fetcher)
    expect((await handler(request('untrusted.example'))).status).toBe(400)
    expect((await handler(request())).status).toBe(503)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('uses a fixed endpoint and returns timestamped citations with plain text excerpts', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      pages: [{ key: 'City_history', title: 'City history', excerpt: '<span>Highlights</span> and more', url: 'https://untrusted.example' }],
    }))
    const handler = createResearchHandler(new Set([origin]), async () => 'allow', 'CreatorFlowAI (ops@example.test)', fetcher)
    const response = await handler(request())
    expect(response.status).toBe(200)
    const called = new URL(String(fetcher.mock.calls[0][0]))
    expect(called.origin).toBe('https://te.wikipedia.org')
    expect(called.searchParams.get('q')).toBe('Cities & history')
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('error')
    expect(await response.json()).toEqual({
      provider: 'Wikimedia',
      citations: [{ url: 'https://te.wikipedia.org/wiki/City_history', title: 'City history', snippet: 'Highlights and more',
        retrievedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) }],
    })
  })
})
