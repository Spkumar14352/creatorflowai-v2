import { createClient } from '@supabase/supabase-js'
import { createGoogle, credentialContext, digest, ProviderError, uploadEndpoint, vault,
  type Credentials,type YoutubeSettings } from '../supabase/functions/_shared/google-publishing.ts'
import { verifyMp4 } from './publishing/validate.ts'

function required(name:string) {
  const value=process.env[name]
  if(!value)throw new Error('Missing '+name)
  return value
}
if(process.env.CFA_ENABLE_YOUTUBE_WORKER!=='true')throw new Error('YouTube worker is disabled')
const server=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
const google=createGoogle({
  clientId:required('GOOGLE_OAUTH_CLIENT_ID'),secret:required('GOOGLE_OAUTH_CLIENT_SECRET'),callback:required('CFA_GOOGLE_REDIRECT_URL'),
})
const secure=await vault(required('CFA_PUBLISHING_VAULT_KEY'))
type Artifact={path:string;checksum:string;size:number;settings:YoutubeSettings}
type Work={id:string;brandId:string;accountId:string;lease:string;status:string;postId:string|null;size:number|null;
  uploadRef:string|null;artifact:Artifact|null;settings:YoutubeSettings}

async function rpc<T>(name:string,args:Record<string,unknown>) {
  const {data,error}=await server.rpc(name,args)
  if(error)throw new Error('Publishing transition unavailable')
  return data as T
}
const move=(job:Work,action:string,value:string|null=null)=>rpc<boolean>('cfa_publishing_transition',
  {p_job:job.id,p_lease:job.lease,p_action:action,p_value:value})

async function activeCredentials(job:Work) {
  const account=await server.from('social_accounts')
    .select('external_account_id,connection_state').eq('id',job.accountId)
    .eq('brand_id',job.brandId).eq('platform','youtube').maybeSingle()
  if(account.error||account.data?.connection_state!=='connected')throw new ProviderError('permission_required')
  const ref=await server.from('social_credentials_refs').select('secret_ref').eq('social_account_id',job.accountId).single()
  if(ref.error||!ref.data)throw new ProviderError('permission_required')
  const external=account.data.external_account_id as string
  const context=credentialContext(job.brandId,external)
  let credentials=await secure.open<Credentials>(ref.data.secret_ref,context)
  const args={p_brand:job.brandId,p_actor:null,p_account:job.accountId,p_expected:ref.data.secret_ref}
  try {
    if(Date.parse(credentials.expiry)<Date.now()+120000) {
      credentials=await google.refresh(credentials)
      if(!await rpc<boolean>('cfa_social_connection_update',{...args,p_action:'refresh',
        p_replacement:await secure.seal(credentials,context),p_expires:credentials.expiry}))throw new ProviderError('permission_required')
    }
    await google.channel(credentials.access,external)
  } catch(error) {
    if(error instanceof ProviderError&&['expired','permission_required'].includes(error.code))
      await rpc('cfa_social_connection_update',{...args,p_action:error.code})
    throw error
  }
  return {access:credentials.access,external}
}

async function inspect(job:Work,id:string,credentials:{access:string;external:string}) {
  const result=await google.inspect(credentials.access,id,credentials.external,job.settings.privacy)
  if(result==='confirmed')await move(job,'confirmed',job.settings.privacy)
  else if(result==='failed')await move(job,'hold','provider_failed')
  else await move(job,'wait')
  console.log('Publishing job '+job.id+' · '+result)
}

async function artifactBytes(job:Work,asset:Artifact) {
  const response=await server.storage.from('cfa-private-media').download(asset.path)
  if(response.error||!response.data||response.data.size!==asset.size) {
    await move(job,'hold','artifact_unavailable')
    return null
  }
  const bytes=new Uint8Array(await response.data.arrayBuffer())
  if(await digest(bytes)!==asset.checksum){await move(job,'hold','checksum_mismatch');return null}
  if(!await verifyMp4(bytes)){await move(job,'hold','unsupported_media');return null}
  return bytes
}

async function processJob(resume:string|null) {
  const job=await rpc<Work|null>('cfa_claim_publishing',{p_resume:resume})
  if(!job){console.log('No eligible publishing jobs.');return}
  try {
    if(!job.postId&&job.settings.privacy!=='private'&&process.env.CFA_YOUTUBE_ALLOW_NONPRIVATE!=='true') {
      await move(job,'hold','connection_unavailable');return
    }
    const credentials=await activeCredentials(job)
    if(job.postId){await inspect(job,job.postId,credentials);return}
    // Resumable status queries do not send new bytes. Reconcile these before doing anything mutable.
    let reference=job.uploadRef?uploadEndpoint(await secure.open<string>(job.uploadRef,'upload:'+job.id)):null
    let offset=0
    const savedSize=job.size
    if(reference&&savedSize) {
      const status=await google.session(reference,credentials.access,savedSize)
      if(status.id){await move(job,'accepted',status.id);await inspect(job,status.id,credentials);return}
      offset=status.offset
    }
    if(!job.artifact) {
      if(job.status==='validating')await move(job,'begin')
      else await move(job,'hold','approval_changed')
      return
    }
    if(!reference&&job.status!=='validating'){await move(job,'hold','session_unavailable');return}
    const bytes=await artifactBytes(job,job.artifact)
    if(!bytes)return
    if(!reference) {
      if(!await move(job,'begin'))return
      reference=await google.startUpload(credentials.access,bytes.length,job.settings)
      await move(job,'session',await secure.seal(reference,'upload:'+job.id))
    }
    if(!await move(job,'before_bytes'))return
    const uploaded=await google.session(reference,credentials.access,bytes.length,bytes,offset)
    if(!uploaded.id){await move(job,'wait');return}
    await move(job,'accepted',uploaded.id)
    await inspect(job,uploaded.id,credentials)
  } catch(error) {
    const code=error instanceof ProviderError?error.code:'ambiguous'
    const safeCode=['permission_required','expired'].includes(code)?'connection_unavailable':code
    try { await move(job,'hold',safeCode) }
    catch { console.error('Lease expired or state changed. Inspect the existing job before continuing.') }
    console.error('Publishing job '+job.id+' · '+safeCode)
    process.exitCode=1
  }
}

const [action,id]=process.argv.slice(2)
try {
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  if(action==='claim')await processJob(null)
  else if(action==='resume'&&id&&uuid.test(id))await processJob(id)
  else if(action==='poll') {
    const {data,error}=await server.from('publishing_jobs').select('id').eq('status','processing').not('authorized_at','is',null).order('updated_at').limit(5)
    if(error)throw new Error('Could not read processing jobs')
    for(const job of data)await processJob(job.id)
  } else throw new Error('Use claim, poll, or resume JOB_UUID')
} catch {
  console.error('Worker operation could not be confirmed. Inspect the persisted job before retrying.')
  process.exitCode=1
}
