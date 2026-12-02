import type { SupabaseClient } from '@supabase/supabase-js'
import { dateShift,providerToday,type Daily,type Values } from './metrics'
import type { Content } from './recommendations'
export type Report={
  rows:Content[]; daily:Daily[]; publishing:{day:string;publications:number}[]
  groups:{format:string;campaign:string|null;campaign_name:string|null;views:number|null;watch_minutes:number|null;measured:number;items:number}[]
  cumulative?:{metrics:Values;retrievedAt:string}|null
  total:number;measured:number;published:number;synced:string|null;source:string;complete:boolean;cohort:string|null
}
export type Filters={start:string;end:string;account?:string;publication?:string;project?:string;campaign?:string;format?:string;language?:string;query?:string;offset?:number}
export type Account={id:string;platform:string;display_name:string|null;connection_state:string;scopes:string[]}
export type Sync={id:string;account_id:string;created_at:string;updated_at:string;state:string;attempts:number;due_at:string;
  error_code:string|null;successful:number;skipped:number}
export type Provider={readiness:string;refresh_minutes:number}
export type Decision={publication_id:string;kind:string;status:string}
export type ExperimentBody={name:string;hypothesis:string;type:string;status:string;metric:string;supporting:string;original:string;
  alternative:string;start:string;end:string;notes:string}
export type Experiment={id:string;publication_id:string;body:ExperimentBody}
export type Campaign={id:string;name:string}
export const analyticsScope='https://www.googleapis.com/auth/yt-analytics.readonly'
export function initialRange(days=28) {
  const today=providerToday()
  return {start:dateShift(today,-days),end:dateShift(today,-1)}
}
export async function readReport(client:SupabaseClient,brand:string,filter:Filters,signal?:AbortSignal) {
  let request=client.rpc('cfa_analytics_report',{p_brand:brand,p_start:filter.start,p_end:filter.end,p_account:filter.account||null,
    p_publication:filter.publication||null,p_project:filter.project||null,p_campaign:filter.campaign||null,p_format:filter.format||null,
    p_language:filter.language||null,p_query:filter.query||null,p_offset:filter.offset??0})
  if(signal)request=request.abortSignal(signal)
  const {data,error}=await request
  if(error||!data)throw new Error('Analytics report unavailable. Verify brand access, reporting dates, and the Phase 5D migration.')
  return data as Report
}
