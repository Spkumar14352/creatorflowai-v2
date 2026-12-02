import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertReleaseIdentity, releaseEnvironment } from './release-environment.mjs'

const origin = 'https://abcdefghijklmnopqrst.supabase.co'
const staging = { SUPABASE_URL: origin, CFA_RELEASE_ENV: 'staging', CFA_EXPECTED_SUPABASE_ORIGIN: origin }

test('rejects undeclared hosted databases and origin mismatches before requests', () => {
  assert.throws(() => releaseEnvironment({ SUPABASE_URL: origin }))
  assert.throws(() => releaseEnvironment({ ...staging, SUPABASE_URL: origin + '/rest/v1' }))
  assert.throws(() => releaseEnvironment({ ...staging, VITE_SUPABASE_URL: 'https://example.org' }))
  assert.throws(() => releaseEnvironment({ ...staging, CFA_RELEASE_ENV: 'production' }, true))
  assert.throws(() => releaseEnvironment({ ...staging, CFA_RELEASE_ENV: 'production', CFA_ENABLE_BILLING: 'true' }))
  assert.equal(releaseEnvironment({ SUPABASE_URL: 'http://127.0.0.1:54321' }), null)
})

test('requires the database marker to agree with the configured staging identity', () => {
  const expected = releaseEnvironment(staging, true)
  assert.throws(() => assertReleaseIdentity(expected, null))
  assert.throws(() => assertReleaseIdentity(expected, { ...expected, environment: 'production' }))
  assert.throws(() => assertReleaseIdentity(expected, { ...expected, projectRef: 'wrong' }))
  assert.doesNotThrow(() => assertReleaseIdentity(expected, expected))
})

test('capability evidence cannot claim verification without a timestamp and reference', async () => {
  const { readFile } = await import('node:fs/promises')
  const registry = JSON.parse(await readFile(new URL('../docs/release-capabilities.json', import.meta.url), 'utf8'))
  assert.equal(new Set(registry.map(({ id }) => id)).size, registry.length)
  for (const item of registry) {
    assert.ok(item.dependencies && item.evidence && item.blocker)
    if (item.hostedVerification === 'Passed') assert.ok(Number.isFinite(Date.parse(item.lastVerifiedAt)))
    else assert.match(item.approvedAvailability, /^Disabled/)
  }
})
