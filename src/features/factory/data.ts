import type { SupabaseClient } from '@supabase/supabase-js'

export type Series = { id: string; revision: number }
export type SeriesVersion = {
  series_id: string; revision: number; name: string; language: string; short_seconds: number; long_seconds: number
  editorial: Record<string, string>
}
export type VaultEntry = { id: string; revision: number }
export type VaultRevision = {
  vault_id: string; revision: number; title: string; category: string; source_url: string
  evidence: Record<string, string>; verification: string; research_source_id: string | null
}
export type Topic = {
  id: string; series_id: string; title: string; format: string; state: string; title_key: string
  vault_id: string | null; vault_revision: number | null
}
type Episode = { id: string; topic_id: string; project_id: string; research_id: string | null; workflow_id: string | null; series_revision: number; target_seconds: number; planned_date: string | null }
type Schedule = { id: string; series_id: string; weekdays: number[]; local_time: string; zone: string; enabled: boolean; format: string }
type Occurrence = { schedule_id: string; scheduled_at: string; topic_id: string | null }
type ResearchSource = { id: string; title: string | null; url: string }
type Export = { project_id: string; status: string }
type Workflow = { id: string; state: string }
type Blueprint = { project_id: string; reviewed_at: string | null }

export async function getFactory(client: SupabaseClient, brand: string, signal: AbortSignal) {
  async function read<T>(table: string, columns: string, order: string) {
    const { data, error } = await client.from(table).select(columns).eq('brand_id', brand)
      .order(order, { ascending: false }).range(0, 499).abortSignal(signal)
    if (error) throw error
    return data as T[]
  }
  const [series, versions, vault, revisions, topics, episodes, schedules, occurrences, sources, exports, blueprints, workflows] = await Promise.all([
    read<Series>('factory_series','id,revision','revision'),
    read<SeriesVersion>('factory_series_versions','series_id,revision,name,language,short_seconds,long_seconds,editorial','revision'),
    read<VaultEntry>('factory_vault','id,revision','revision'),
    read<VaultRevision>('factory_vault_versions','vault_id,revision,title,category,source_url,evidence,verification,research_source_id','revision'),
    read<Topic>('factory_topics','id,series_id,title,format,state,title_key,vault_id,vault_revision','created_at'),
    read<Episode>('factory_episodes','id,topic_id,project_id,research_id,workflow_id,series_revision,target_seconds,planned_date','created_at'),
    read<Schedule>('factory_schedules','id,series_id,weekdays,local_time,zone,enabled,format','starts_on'),
    read<Occurrence>('factory_occurrences','schedule_id,scheduled_at,topic_id','scheduled_at'),
    read<ResearchSource>('research_sources','id,title,url','created_at'),
    read<Export>('exports','project_id,status','created_at'),
    read<Blueprint>('blueprint_versions','project_id,reviewed_at','created_at'),
    read<Workflow>('workflow_runs','id,state','created_at'),
  ])
  return {
    series: series.flatMap((row) => versions.filter((version) => version.series_id === row.id && version.revision === row.revision)),
    vault: vault.flatMap((row) => revisions.filter((version) => version.vault_id === row.id && version.revision === row.revision)),
    versions, revisions, topics, episodes, schedules, occurrences, sources, exports, blueprints, workflows,
  }
}

export function sourceKey(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS source URL without credentials.')
  url.hash = ''
  if (url.hostname === 'github.com') {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length >= 2) return 'github.com/' + parts.slice(0, 2).join('/').replace(/\.git$/i, '').toLowerCase()
  }
  return url.href
}

export function relatedTopics(topic: Topic, topics: Topic[], revisions: VaultRevision[]) {
  function source(candidate: Topic) {
    const entry = revisions.find((row) => row.vault_id === candidate.vault_id && row.revision === candidate.vault_revision)
    if (!entry) return null
    try { return sourceKey(entry.source_url) } catch { return null }
  }
  const key = source(topic)
  return topics.filter((candidate) => candidate.id !== topic.id && candidate.series_id === topic.series_id
    && (candidate.title_key === topic.title_key || (key && source(candidate) === key)))
}
