import { readBody } from '../_shared/request-body.ts'

export function githubRepository(value: unknown) {
  if (typeof value !== 'string' || value.length > 250) return null
  const match = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})\/?$/i.exec(value.trim())
  const repository = match?.[2].replace(/\.git$/i, '')
  if (!match || !repository || ['.','..'].includes(repository)) return null
  return { owner: match[1], repository, canonical: 'https://github.com/'+match[1]+'/'+repository }
}

export async function readPublicRepository(value: ReturnType<typeof githubRepository>, fetcher = fetch) {
  if (!value) return null
  const endpoint = 'https://api.github.com/repos/'+encodeURIComponent(value.owner)+'/'+encodeURIComponent(value.repository)
  const response = await fetcher(endpoint, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CreatorFlowAI', 'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'error', signal: AbortSignal.timeout(6000),
  })
  if (!response.ok) return null
  const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBody(response,131072)))
  if (data?.private !== false || typeof data.full_name !== 'string') return null
  const bounded = (item: unknown, max: number) => typeof item === 'string' ? item.slice(0,max) : null
  const count = (item: unknown) => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 ? item : null
  return {
    name: bounded(data.full_name, 150), description: bounded(data.description, 600), language: bounded(data.language, 80),
    stars: count(data.stargazers_count), forks: count(data.forks_count),
    updated: bounded(data.updated_at, 50), license: bounded(data.license?.spdx_id, 50),
    archived: typeof data.archived === 'boolean' ? data.archived : null,
    topics: Array.isArray(data.topics) ? data.topics.filter((item: unknown) => typeof item === 'string').slice(0,20).map((item:string) => item.slice(0,80)) : [],
    url: value.canonical, retrievedAt: new Date().toISOString(),
  }
}
