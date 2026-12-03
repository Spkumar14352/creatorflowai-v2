import { expect, test, vi } from 'vitest'
import { relatedTopics, sourceKey, type Topic } from './data'
import { githubRepository, readPublicRepository } from '../../../supabase/functions/factory-github/metadata'

test('represents GitHub references by repository and leaves credential URLs unavailable', () => {
  expect(sourceKey('https://github.com/Owner/Repo/blob/main/README.md')).toBe('github.com/owner/repo')
  expect(sourceKey('https://example.test/reference#heading')).toBe('https://example.test/reference')
  expect(() => sourceKey('https://github.com@example.test/repo')).toThrow()
  expect(githubRepository('https://github.com@example.test/repo')).toBeNull()
  expect(githubRepository('https://github.com/owner/../')).toBeNull()
  expect(githubRepository('https://github.com/Owner/Repo.git')?.canonical).toBe('https://github.com/Owner/Repo')
})

test('uses the fixed official API and preserves absent or private data', async () => {
  const repo = githubRepository('https://github.com/Owner/Repo')
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ private:false, full_name:'Owner/Repo', stargazers_count:0 }))
    .mockResolvedValueOnce(Response.json({ private:true, full_name:'Owner/Repo' }))
  await expect(readPublicRepository(repo,fetcher)).resolves.toMatchObject({ stars:0, forks:null, language:null })
  expect(fetcher).toHaveBeenCalledWith('https://api.github.com/repos/Owner/Repo',expect.objectContaining({ redirect:'error' }))
  await expect(readPublicRepository(repo,fetcher)).resolves.toBeNull()
  const oversized = vi.fn<typeof fetch>().mockResolvedValue(new Response(' '.repeat(131073)))
  await expect(readPublicRepository(repo,oversized)).rejects.toThrow('Request too large')
})

test('finds normalized duplicate proposals within the same series', () => {
  const topic: Topic = { id:'a', title:'Heading', title_key:'heading', series_id:'s', state:'proposed', format:'short', vault_id:null,vault_revision:null }
  expect(relatedTopics(topic,[topic,{...topic,id:'b'},{...topic,id:'c',series_id:'different'}],[]).map((match) => match.id)).toEqual(['b'])
})
