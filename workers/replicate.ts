const api = 'https://api.replicate.com/v1'
const predictionId = /^[a-z0-9]{10,64}$/
const modelVersion = /^[a-f0-9]{64}$/

export type Prediction = { id: string; status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled'; output?: unknown }

export function isModelVersion(version: string) {
  return modelVersion.test(version)
}

export function outputUrl(output: unknown) {
  const candidate = Array.isArray(output) && output.length === 1 ? output[0] : output
  if (typeof candidate !== 'string') throw new Error('Provider did not return one supported artifact')
  const url = URL.parse(candidate)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(url.hostname === 'replicate.delivery' || url.hostname.endsWith('.replicate.delivery'))) {
    throw new Error('Provider returned an unapproved artifact hostname')
  }
  return url
}

export function createReplicate(token: string, fetcher = fetch) {
  async function request(path: string, body?: object): Promise<Prediction> {
    const response = await fetcher(api + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error('Provider request could not be confirmed')
    const result = await response.json() as Prediction
    if (!predictionId.test(result.id) || !['starting', 'processing', 'succeeded', 'failed', 'canceled'].includes(result.status)) {
      throw new Error('Provider returned an unrecognized state')
    }
    return result
  }
  function submitInput(version: string, input: Record<string, string | number>) {
    if (!isModelVersion(version)) throw new Error('Use a pinned Replicate model version')
    return request('/predictions', { version, input })
  }

  return {
    submitInput,
    submit(version: string, prompt: string, duration?: number) {
      return submitInput(version, { prompt, ...(duration !== undefined && { duration }) })
    },
    async read(id: string) {
      if (!predictionId.test(id)) throw new Error('Invalid provider reference')
      const result = await request('/predictions/' + id)
      if (result.id !== id) throw new Error('Provider reference mismatch')
      return result
    },
  }
}
