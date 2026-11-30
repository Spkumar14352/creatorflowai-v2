import { describe, expect, it } from 'vitest'
import { readSupabaseConfig } from './config'

const projectUrl = 'https://example.supabase.co'
const exampleKey = 'sb_publishable_test_fixture'

describe('Supabase browser configuration', () => {
  it('reports an unconfigured environment', () => {
    expect(readSupabaseConfig()).toEqual({ status: 'missing' })
  })

  it('requires both values', () => {
    expect(readSupabaseConfig(projectUrl)).toEqual({ status: 'invalid' })
    expect(readSupabaseConfig(undefined, exampleKey)).toEqual({ status: 'invalid' })
  })

  it.each(['http://example.supabase.co', 'https://example.supabase.co/rest/v1',
    'https://user@example.supabase.co', 'https://example.supabase.co/?test=1', 'invalid'])(
    'rejects an invalid project origin (%s)', (url) => {
      expect(readSupabaseConfig(url, exampleKey)).toEqual({ status: 'invalid' })
    },
  )

  it('rejects secret and legacy JWT keys', () => {
    expect(readSupabaseConfig(projectUrl, 'sb_secret_fixture')).toEqual({ status: 'invalid' })
    expect(readSupabaseConfig(projectUrl, 'header.payload.signature')).toEqual({ status: 'invalid' })
  })

  it('normalizes a valid configuration without a network request', () => {
    expect(readSupabaseConfig(` ${projectUrl}/ `, exampleKey)).toEqual({
      status: 'configured',
      url: projectUrl,
      publishableKey: exampleKey,
    })
  })
})
