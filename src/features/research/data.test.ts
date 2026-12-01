import { describe, expect, it } from 'vitest'
import { fromVersion, seoFile, sourceUrl, type Version } from './data'

const version: Version = {
  id: 'research-2', series_id: 'series', version_no: 2, topic: 'City history', language: 'te', project_id: 'project',
  recommendations: { keywords: 'history' },
  research_sources: [
    { url: 'https://example.org/second', title: 'Second', position: 1, retrieved_at: null, evidence: null },
    { url: 'https://example.org/first', title: 'First', position: 0, retrieved_at: '2026-12-01T12:00:00Z',
      evidence: { excerpt: 'An observation' } },
  ],
  seo_packages: [{ version_no: 7, content: { title: 'నగర చరిత్ర', description: 'A history outline' } }],
}

describe('research sources and SEO exports', () => {
  it('allows only HTTPS source links without credentials or ambiguous separators', () => {
    expect(sourceUrl('https://example.org/topic')).toBe('https://example.org/topic')
    expect(sourceUrl('javascript:alert(1)')).toBeNull()
    expect(sourceUrl('https://name@example.org/topic')).toBeNull()
    expect(sourceUrl('https://example.org/one two')).toBeNull()
    expect(sourceUrl('https://example.org\\bad')).toBeNull()
  })

  it('hydrates ordered citations with their evidence and timestamps', () => {
    const draft = fromVersion(version)
    expect(draft.citations.map((item) => item.title)).toEqual(['First', 'Second'])
    expect(draft.citations[0]).toMatchObject({ snippet: 'An observation', retrievedAt: '2026-12-01T12:00:00.000Z' })
    expect(draft.citations[1].retrievedAt).toBe('')
  })

  it('exports the saved research and SEO version IDs with the exact citations and language', () => {
    const file = seoFile(version)
    expect(file.filename).toBe('City-history-te-seo-v7.json')
    expect(JSON.parse(file.content)).toMatchObject({
      researchVersionId: 'research-2', researchVersion: 2, seoVersion: 7, language: 'te',
      package: { title: 'నగర చరిత్ర' },
      citations: [{ title: 'First', url: 'https://example.org/first' }, { title: 'Second', url: 'https://example.org/second' }],
    })
  })
})
