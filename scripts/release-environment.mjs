export function releaseEnvironment(env, stagingOnly = false) {
  const url = new URL(env.SUPABASE_URL ?? '')
  if (!stagingOnly && !env.CFA_RELEASE_ENV && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return null
  const environment = env.CFA_RELEASE_ENV
  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(env.CFA_EXPECTED_SUPABASE_ORIGIN ?? '')
  if (!match || !['production', 'staging'].includes(environment) || (stagingOnly && environment !== 'staging')
    || env.SUPABASE_URL?.replace(/\/$/, '') !== match[0]
    || (env.VITE_SUPABASE_URL && env.VITE_SUPABASE_URL.replace(/\/$/, '') !== match[0])) {
    throw new Error('Release environment and expected Supabase origin must match')
  }
  if (environment !== 'staging' && (env.CFA_ENABLE_BILLING === 'true' || env.CFA_ENABLE_TEST_SUBSCRIPTIONS === 'true')) {
    throw new Error('Test financial activity requires the dedicated staging environment')
  }
  return { environment, projectRef: match[1], origin: match[0] }
}

export function assertReleaseIdentity(expected, observed) {
  if (expected && (observed?.environment !== expected.environment || observed?.projectRef !== expected.projectRef)) {
    throw new Error('Database release identity does not match the declared environment')
  }
}
