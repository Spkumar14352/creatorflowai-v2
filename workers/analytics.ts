import { createClient } from '@supabase/supabase-js'
import { createGoogle, credentialContext, ProviderError, vault, youtubeAnalyticsScope, type Credentials } from '../supabase/functions/_shared/google-publishing.ts'
import { AnalyticsError, youtubeAnalytics } from './analytics/youtube.ts'

function required(name:string) {
  const value=process.env[name]
  if(!value)throw new Error('Missing '+name)
  return value
}
if(process.env.CFA_ENABLE_YOUTUBE_ANALYTICS!=='true')throw new Error('YouTube analytics worker is disabled')
const server=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
const google=createGoogle({clientId:required('GOOGLE_OAUTH_CLIENT_ID'),secret:required('GOOGLE_OAUTH_CLIENT_SECRET'),
  callback:required('CFA_GOOGLE_REDIRECT_URL')})
const secure=await vault(required('CFA_PUBLISHING_VAULT_KEY'))
const reports=youtubeAnalytics()
type Work={id:string;brand:string;account:string;lease:string}
type Publication={id:string;video:string;start:string;finish:string}
async function rpc<T>(name:string,args:Record<string,unknown>={}) {
  const {data,error}=await server.rpc(name,args).abortSignal(AbortSignal.timeout(10000))
  if(error)throw new Error(name+' was not confirmed')
  return data as T
}
async function credentials(work:Work) {
  const account=await server.from('social_accounts').select('external_account_id,scopes,connection_state')
    .eq('brand_id',work.brand).eq('id',work.account).eq('platform','youtube').single()
  if(account.error||account.data.connection_state!=='connected'||!account.data.scopes.includes(youtubeAnalyticsScope))
    throw new AnalyticsError('permission_required')
  const ref=await server.from('social_credentials_refs').select('secret_ref').eq('social_account_id',work.account).single()
  if(ref.error)throw new AnalyticsError('permission_required')
  const channel=account.data.external_account_id as string
  const key=credentialContext(work.brand,channel)
  let tokens=await secure.open<Credentials>(ref.data.secret_ref,key)
  if(!tokens.scopes.includes(youtubeAnalyticsScope))throw new AnalyticsError('permission_required')
  if(Date.parse(tokens.expiry)<Date.now()+90000) {
    try {tokens=await google.refresh(tokens)}
    catch(error) {
      if(error instanceof ProviderError&&error.code==='expired')await rpc('cfa_social_connection_update',{
        p_brand:work.brand,p_actor:null,p_account:work.account,p_action:'expired',p_expected:ref.data.secret_ref,
      })
      throw error
    }
    if(!tokens.scopes.includes(youtubeAnalyticsScope))throw new AnalyticsError('permission_required')
    const saved=await rpc<boolean>('cfa_social_connection_update',{p_brand:work.brand,p_actor:null,p_account:work.account,
      p_action:'refresh',p_expected:ref.data.secret_ref,p_replacement:await secure.seal(tokens,key),p_expires:tokens.expiry})
    if(!saved)throw new AnalyticsError('permission_required')
  }
  return {access:tokens.access,channel}
}

async function claim() {
  const work=await rpc<Work|null>('cfa_analytics_claim')
  if(!work){console.log('No analytics synchronization due.');return}
  const args={p_id:work.id,p_lease:work.lease}
  try {
    const tokens=await credentials(work)
    for(let i=0;i<3;i+=1) {
      const [entry]=await rpc<Publication[]>('cfa_analytics_batch',args)
      if(!entry) {
        const state=await rpc<string>('cfa_analytics_record',{...args,p_publication:null,p_rows:null,p_action:'complete'})
        console.log('Analytics job '+work.id+' · '+state)
        return
      }
      const snapshot=await reports.content(tokens.access,entry.video,tokens.channel)
      try {
        const rows=snapshot&&entry.start<=entry.finish?await reports.daily(tokens.access,entry.video,entry.start,entry.finish):[]
        await rpc('cfa_analytics_record',{...args,p_publication:entry.id,p_rows:rows,p_action:snapshot?'record':'non_public',p_cumulative:snapshot})
      } catch(error) {
        if(!(error instanceof AnalyticsError)||error.code!=='invalid_report')throw error
        await rpc('cfa_analytics_record',{...args,p_publication:entry.id,p_rows:null,p_action:'skip'})
      }
    }
    await rpc('cfa_analytics_fail',{...args,p_action:'yield',p_code:null})
    console.log('Analytics job '+work.id+' saved its cursor.')
  } catch(error) {
    const code=error instanceof AnalyticsError?error.code:error instanceof ProviderError?
      (error.code==='rate_limited'?'rate_limited':error.code==='expired'||error.code==='permission_required'?'permission_required':'transient'):'transient'
    try {await rpc('cfa_analytics_fail',{...args,p_action:'fail',p_code:code})}
    catch {console.error('Analytics job lease or result could not be confirmed. Inspect its persisted state.')}
    console.error('Analytics job '+work.id+' · '+code)
    process.exitCode=1
  }
}
try {
  const [command,id]=process.argv.slice(2)
  if(command==='claim')await claim()
  else if(command==='recover')console.log('Recovered analytics leases: '+await rpc<number>('cfa_analytics_recover'))
  else if(command==='status'&&id&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    const {data,error}=await server.from('analytics_sync_jobs').select('id,state,attempts,due_at,error_code,successful,skipped')
      .eq('id',id).maybeSingle().abortSignal(AbortSignal.timeout(10000))
    if(error||!data)throw new Error('Analytics job status unavailable')
    console.log(JSON.stringify(data))
  } else throw new Error('Use claim, recover, or status JOB_UUID')
} catch(error) {
  console.error(error instanceof Error?error.message:'Analytics worker failed')
  process.exitCode=1
}
