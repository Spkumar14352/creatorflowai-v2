export type SupabaseConfig =
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'configured'; url: string; publishableKey: string }

export function readSupabaseConfig(
  rawUrl?: string,
  rawKey?: string,
): SupabaseConfig {
  const rawProjectUrl = rawUrl?.trim()
  const publishableKey = rawKey?.trim()
  if (!rawProjectUrl && !publishableKey) return { status: 'missing' }
  if (!rawProjectUrl || !publishableKey || !/^sb_publishable_[\w-]+$/.test(publishableKey)) {
    return { status: 'invalid' }
  }

  const url = URL.parse(rawProjectUrl)
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) {
    return { status: 'invalid' }
  }

  return { status: 'configured', url: url.origin, publishableKey }
}
