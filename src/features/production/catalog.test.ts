import { createClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { loadCatalog, type ProductionSection } from './catalog'

function clientWithResponse(body: unknown, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(body, { status }))
  const client = createClient('https://example.supabase.co', 'sb_publishable_test_fixture', {
    global: { fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  })
  return { client, fetch }
}

describe('Phase 2 production catalog', () => {
  it.each([
    ['media', 'media_assets', 'id,name,category,created_at'],
    ['queue', 'generation_jobs', 'id,job_type,status,progress,created_at,project_id,job_events(safe_details),asset_versions(id,asset_id)'],
    ['exports', 'exports', 'id,export_type,status,verified_at,created_at,asset_versions(id,asset_id)'],
  ] as const)('reads %s for the selected brand with bounded pagination',
    async (section: ProductionSection, table, fields) => {
      const { client, fetch } = clientWithResponse([])
      const controller = new AbortController()
      await expect(loadCatalog(client, section, 'brand-id', 1, controller.signal))
        .resolves.toEqual({ section, rows: [] })

      const [input, options] = fetch.mock.calls[0]
      const url = new URL(String(input))
      expect(url.pathname).toBe('/rest/v1/' + table)
      expect(url.searchParams.get('brand_id')).toBe('eq.brand-id')
      expect(url.searchParams.get('select')).toBe(fields)
      expect(url.searchParams.get('offset')).toBe('25')
      expect(url.searchParams.get('limit')).toBe('26')
      expect(url.searchParams.get('archived_at')).toBe(section === 'media' ? 'is.null' : null)
      expect(options?.method).toBe('GET')
      expect(options?.signal).toBe(controller.signal)
    })

  it('distinguishes an unapplied schema from an empty catalog', async () => {
    const { client } = clientWithResponse({ code: 'PGRST205', message: 'Table unavailable' }, 404)
    await expect(loadCatalog(client, 'media', 'brand-id', 0, new AbortController().signal))
      .rejects.toThrow('Phase 2 schema is unavailable')
  })
})
