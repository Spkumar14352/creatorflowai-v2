import type { SupabaseClient } from '@supabase/supabase-js'

export type Source = { url: string; title: string; snippet: string; retrievedAt: string }
export const researchFields = {
  platform: 'Platform', region: 'Target region', audience: 'Target audience', goal: 'Content goal',
  opportunities: 'Content opportunities and ideas', keywords: 'Candidate keywords', intent: 'Search intent notes',
  competitors: 'Competitor content and gaps',
}
export const seoFields = {
  title: 'Video title', description: 'Description', hook: 'Opening hook', hashtags: 'Hashtags',
  tags: 'Tags', outline: 'Content outline', thumbnail: 'Thumbnail concept',
}
export type ResearchNotes = Record<keyof typeof researchFields, string>
export type Seo = Record<keyof typeof seoFields, string>
export type Draft = {
  topic: string; language: string; project: string; notes: ResearchNotes; citations: Source[]; seo: Seo
}
type StoredSource = {
  url: string; title: string | null; retrieved_at: string | null; position: number
  evidence: { excerpt?: string; reportedRetrievedAt?: string } | null
}
export type Version = {
  id: string; series_id: string | null; version_no: number; topic: string; language: string | null; project_id: string | null
  recommendations: Partial<ResearchNotes> | null
  research_sources: StoredSource[]
  seo_packages: { version_no: number; content: Partial<Seo> }[]
}
export const blankSource = (): Source => ({ url: '', title: '', snippet: '', retrievedAt: '' })
export const blankDraft = (project = ''): Draft => ({
  topic: '', language: 'en', project,
  notes: { platform: 'YouTube', region: 'Global', audience: '', goal: '', opportunities: '', keywords: '', intent: '', competitors: '' },
  citations: [],
  seo: { title: '', description: '', hook: '', hashtags: '', tags: '', outline: '', thumbnail: '' },
})

export function sourceUrl(value: string) {
  if (/[\\\s]/.test(value)) return null
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : null
}

export function fromVersion(version: Version): Draft {
  const defaults = blankDraft(version.project_id ?? '')
  return {
    topic: version.topic, language: version.language ?? 'en', project: defaults.project,
    notes: { ...defaults.notes, ...version.recommendations },
    citations: [...version.research_sources].sort((a, b) => a.position - b.position).map((row) => ({
      url: row.url, title: row.title ?? '', snippet: row.evidence?.excerpt ?? '',
      retrievedAt: row.evidence?.reportedRetrievedAt || (row.retrieved_at ? new Date(row.retrieved_at).toISOString() : ''),
    })),
    seo: Object.fromEntries(Object.entries(defaults.seo).map(([key, fallback]) => {
      const value = version.seo_packages[0]?.content[key as keyof Seo]
      return [key, typeof value === 'string' ? value : fallback]
    })) as Seo,
  }
}

export async function loadResearch(client: SupabaseClient, brandId: string, projectId: string,
  signal: AbortSignal, page = 0, pinned = '') {
  const columns = 'id,series_id,version_no,topic,language,project_id,recommendations,research_sources(url,title,retrieved_at,position,evidence),seo_packages(version_no,content)'
  const base = client.from('research_briefs').select(columns).eq('brand_id', brandId)
  if (projectId) base.eq('project_id', projectId)
  const { data, error } = await base.order('created_at', { ascending: false }).order('id')
    .range(page * 30, page * 30 + 30).abortSignal(signal).overrideTypes<Version[], { merge: false }>()
  if (error) throw new Error('Could not load research history. Confirm the Batch 4A migration and retry.')
  if (pinned && !data.some((item) => item.id === pinned)) {
    const query = client.from('research_briefs').select(columns).eq('brand_id', brandId).eq('id', pinned)
    if (projectId) query.eq('project_id', projectId)
    const exact = await query.abortSignal(signal).maybeSingle().overrideTypes<Version, { merge: false }>()
    if (exact.error || !exact.data) throw new Error('The exact research version is unavailable.')
    data.unshift(exact.data)
  }
  return data
}

export function seoFile(version: Version) {
  const draft = fromVersion(version)
  const record = version.seo_packages[0]
  if (!record) throw new Error('No saved SEO package.')
  const name = (draft.topic.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'research') + '-' + draft.language
  return {
    filename: `${name}-seo-v${record.version_no}.json`,
    content: JSON.stringify({
      projectId: draft.project, researchVersionId: version.id, researchVersion: version.version_no,
      seoVersion: record.version_no, topic: draft.topic, language: draft.language, package: draft.seo,
      citations: draft.citations,
    }, null, 2),
  }
}
