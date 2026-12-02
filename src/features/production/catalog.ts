import type { SupabaseClient } from '@supabase/supabase-js'

export const productionSections = {
  media: {
    path: '/media',
    label: 'Media Library',
    title: 'Media Library',
    heading: 'All assets',
    empty: 'There are no media assets for this brand.',
  },
  queue: {
    path: '/queue',
    label: 'Render Queue',
    title: 'Generation & Render Queue',
    heading: 'All jobs',
    empty: 'There are no generation jobs for this brand.',
  },
  exports: {
    path: '/exports',
    label: 'Export Center',
    title: 'Export Center',
    heading: 'Export history',
    empty: 'There are no exports for this brand.',
  },
}

export type ProductionSection = keyof typeof productionSections
type BaseRow = { id: string; created_at: string }
export type MediaRow = BaseRow & { name: string; category: string }
export type JobRow = BaseRow & { job_type: string; status: string; progress: number | null; project_id: string
  asset_versions: { id: string; asset_id: string } | null
  job_events: { safe_details: { retrySafe?: boolean } }[] }
export type ExportRow = BaseRow & { export_type: string; status: string; verified_at: string | null; asset_versions: { id: string; asset_id: string } | null }
export type Catalog =
  | { section: 'media'; rows: MediaRow[] }
  | { section: 'queue'; rows: JobRow[] }
  | { section: 'exports'; rows: ExportRow[] }

export const pageSize = 25

function verify<T>(result: { data: T | null; error: { code: string } | null }): T {
  if (result.error?.code === 'PGRST205' || result.error?.code === '42P01') {
    throw new Error('The Phase 2 schema is unavailable. Ask your administrator to verify the staging migration.')
  }
  if (result.error || result.data === null) throw new Error('Could not load these records. Please retry.')
  return result.data
}

export async function loadCatalog(client: SupabaseClient, section: ProductionSection,
  brandId: string, page: number, signal: AbortSignal, mediaFilter?:{search:string;category:string}): Promise<Catalog> {
  const start = page * pageSize
  const end = start + pageSize

  switch (section) {
    case 'media': {
      const query=client.from('media_assets').select('id,name,category,created_at')
        .eq('brand_id', brandId).is('archived_at', null)
      if(mediaFilter?.category)query.eq('category',mediaFilter.category)
      const search=mediaFilter?.search.trim().slice(0,100).replace(/[\\%_]/g,'\\$&')
      if(search)query.ilike('name','%'+search+'%')
      const result=await query.order('created_at', { ascending: false }).order('id').range(start, end).abortSignal(signal)
        .overrideTypes<MediaRow[], { merge: false }>()
      return { section, rows: verify(result) }
    }
    case 'queue': {
      const result = await client.from('generation_jobs').select('id,job_type,status,progress,created_at,project_id,job_events(safe_details),asset_versions(id,asset_id)')
        .eq('brand_id', brandId).eq('job_events.event_type', 'failed')
        .order('created_at', { ascending: false }).order('id')
        .range(start, end).abortSignal(signal).overrideTypes<JobRow[], { merge: false }>()
      return { section, rows: verify(result) }
    }
    case 'exports': {
      const result = await client.from('exports').select('id,export_type,status,verified_at,created_at,asset_versions(id,asset_id)')
        .eq('brand_id', brandId).order('created_at', { ascending: false }).order('id')
        .range(start, end).abortSignal(signal).overrideTypes<ExportRow[], { merge: false }>()
      return { section, rows: verify(result) }
    }
  }
}
