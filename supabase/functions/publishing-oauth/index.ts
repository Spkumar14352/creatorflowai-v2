import { releaseUserAllowed } from '../_shared/release-access.ts'
import {readJson} from '../_shared/request-body.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { authorizationUrl, callbackMatches, challenge, createGoogle, credentialContext, nonce,
  ProviderError, stateCookie, stateHash, statePattern, vault, youtubeAnalyticsScope, type Credentials } from '../_shared/google-publishing.ts'

function required(name:string) {
  const value=Deno.env.get(name)
  if(!value)throw new Error('Missing '+name)
  return value
}

const url=required('SUPABASE_URL')
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
const caller=createClient(url,required('SUPABASE_ANON_KEY'),{auth})
const server=createClient(url,required('SUPABASE_SERVICE_ROLE_KEY'),{auth})
const app={clientId:required('GOOGLE_OAUTH_CLIENT_ID'),secret:required('GOOGLE_OAUTH_CLIENT_SECRET'),callback:required('CFA_GOOGLE_REDIRECT_URL')}
const secure=await vault(required('CFA_PUBLISHING_VAULT_KEY'))
const studio=new URL(required('CFA_PUBLISHING_RETURN_ORIGIN'))
const callback=new URL(app.callback)
if(studio.protocol!=='https:'||studio.origin!==studio.href.slice(0,-1)||callback.protocol!=='https:'||
  callback.origin!==new URL(url).origin||callback.search||callback.hash||callback.username||callback.password||
  callback.pathname!=='/functions/v1/publishing-oauth/callback')throw new Error('Invalid OAuth origins')
const google=createGoogle(app)
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const allowed=new Set(required('CFA_STUDIO_ORIGINS').split(',').map((item)=>item.trim()))
if(!allowed.has(studio.origin))throw new Error('Return origin must match the approved app origins')

async function rpc<T>(name:string,args:Record<string,unknown>) {
  const {data,error}=await server.rpc(name,args)
  if(error)throw new Error('Publishing operation failed')
  return data as T
}
const secureHeaders={ 'Cache-Control':'no-store','Referrer-Policy':'no-referrer' }
function redirect(destination:string,extra:Record<string,string>={}) {
  return new Response(null,{status:303,headers:{...secureHeaders,...extra,Location:destination}})
}
function back(result:string,extra:Record<string,string>={},analytics=false) {
  const target=new URL(analytics?'/analytics':'/publishing',studio.origin)
  target.searchParams.set('oauth',result)
  return redirect(target.href,extra)
}
type Launch={state:string;challenge:string;expires:number;analytics?:boolean}
type SavedState={brandId:string;actorId:string;accountId:string|null;verifier:string}

async function start(brand:string,actor:string,account:string|null,analytics=false) {
  const state=nonce()
  const verifier=nonce()
  const hash=await stateHash(state)
  await rpc('cfa_oauth_begin',{p_brand:brand,p_actor:actor,p_account:account,p_hash:hash,
    p_verifier:await secure.seal({verifier,analytics},'state:'+hash)})
  const ticket=await secure.seal({state,challenge:await challenge(verifier),expires:Date.now()+5*60*1000,analytics},'launch')
  const target=new URL(app.callback.replace(/callback$/,'launch'))
  target.searchParams.set('ticket',ticket)
  return target.href
}

async function launch(request:URL) {
  try {
    const ticket=await secure.open<Launch>(request.searchParams.get('ticket')??'','launch')
    if(!statePattern.test(ticket.state)||!statePattern.test(ticket.challenge)||ticket.expires<Date.now())return back('expired')
    const cookie=stateCookie(ticket.state)+'='+ticket.state+'; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax'
    return redirect(authorizationUrl(app,ticket.state,ticket.challenge,ticket.analytics),{'Set-Cookie':cookie})
  } catch { return back('error') }
}

async function complete(request:URL, cookies:string|null) {
  const state=request.searchParams.get('state')??''
  if(!callbackMatches(state,cookies))return back('invalid_state')
  const cleanup={'Set-Cookie':stateCookie(state)+'=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax'}
  let analytics=false
  try {
    const hash=await stateHash(state)
    const row=await rpc<SavedState|null>('cfa_oauth_consume',{p_hash:hash})
    if(!row||!await releaseUserAllowed(server,row.actorId))return back('expired',cleanup)
    const proof=await secure.open<string|{verifier:string;analytics:boolean}>(row.verifier,'state:'+hash)
    analytics=typeof proof==='object'&&proof.analytics===true
    if(analytics) {
      const readiness=await server.from('analytics_provider_config').select('readiness').eq('platform','youtube').maybeSingle()
      if(!row.accountId||!readiness.data||Deno.env.get('CFA_ENABLE_YOUTUBE_ANALYTICS')!=='true')
        return back('configuration_required',cleanup,true)
    }
    const code=request.searchParams.get('code')
    if(!code||code.length>3000||request.searchParams.has('error'))return back('denied',cleanup,analytics)
    const existing=row.accountId?await server.from('social_accounts').select('external_account_id')
      .eq('brand_id',row.brandId).eq('id',row.accountId).maybeSingle():null
    if(row.accountId&&!existing?.data)return back('error',cleanup,analytics)
    const tokens=await google.redeem(code,typeof proof==='string'?proof:proof.verifier)
    if(analytics&&!tokens.scopes.includes(youtubeAnalyticsScope))return back('permission_required',cleanup,true)
    const profile=await google.channel(tokens.access,existing?.data?.external_account_id)
    await rpc('cfa_connect_youtube',{p_brand:row.brandId,p_actor:row.actorId,p_account:row.accountId,p_external:profile.id,
      p_name:profile.name,p_profile:profile.profile,p_scopes:tokens.scopes,p_expires:tokens.expiry,
      p_secret:await secure.seal(tokens,credentialContext(row.brandId,profile.id))})
    return back('connected',cleanup,analytics)
  } catch(error) {
    return back(error instanceof ProviderError?error.code:'error',cleanup,analytics)
  }
}

async function testConnection(brand:string,actor:string,id:string) {
  const {data:account,error}=await server.from('social_accounts').select('id,external_account_id,connection_state')
    .eq('brand_id',brand).eq('id',id).eq('platform','youtube').maybeSingle()
  if(error||!account||account.connection_state==='disconnected')throw new Error('Account unavailable')
  const ref=await server.from('social_credentials_refs').select('secret_ref').eq('social_account_id',id).single()
  if(ref.error)throw new Error('Credentials unavailable')
  const binding=credentialContext(brand,account.external_account_id)
  const old=await secure.open<Credentials>(ref.data.secret_ref,binding)
  const args={p_brand:brand,p_actor:actor,p_account:id,p_expected:ref.data.secret_ref}
  try {
    const active=Date.parse(old.expiry)<Date.now()+60_000?await google.refresh(old):old
    await google.channel(active.access,account.external_account_id)
    const saved=await rpc<boolean>('cfa_social_connection_update',{...args,p_action:'verify',
      p_replacement:active===old?null:await secure.seal(active,binding),p_expires:active.expiry})
    if(!saved)throw new Error('Account changed')
  } catch(error) {
    if(error instanceof ProviderError&&['expired','permission_required'].includes(error.code))
      await rpc('cfa_social_connection_update',{...args,p_action:error.code})
    throw error
  }
}

Deno.serve(async(request)=>{
  const route=new URL(request.url)
  if(request.method==='GET'&&route.pathname.endsWith('/launch'))return launch(route)
  if(request.method==='GET'&&route.pathname.endsWith('/callback'))return complete(route,request.headers.get('Cookie'))
  const origin=request.headers.get('Origin')
  const headers=new Headers({...secureHeaders,Vary:'Origin'})
  const reply=(body:object,status=200)=>Response.json(body,{status,headers})
  if(!origin||!allowed.has(origin))return reply({error:'Origin denied'},403)
  headers.set('Access-Control-Allow-Origin',origin)
  headers.set('Access-Control-Allow-Methods','POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers','authorization, apikey, x-client-info, content-type')
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers})
  if(request.method!=='POST')return reply({error:'Method denied'},405)
  const token=request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if(!token)return reply({error:'Sign in required'},401)
  try {
    const {data,error}=await caller.auth.getUser(token)
    if(error||!data.user)return reply({error:'Sign in required'},401)
    if(!await releaseUserAllowed(server,data.user.id))return reply({error:'Release access unavailable'},403)
    const input=await readJson(request,4096).catch(()=>null)
    if(!input||typeof input!=='object'||Array.isArray(input))return reply({error:'Invalid request'},400)
    const {brandId,accountId,action}=input as Record<string,unknown>
    if(typeof brandId!=='string'||!uuid.test(brandId)||(typeof action!=='string'||!['connect','test','disconnect','analytics'].includes(action))||
      (accountId!==null&&(typeof accountId!=='string'||!uuid.test(accountId)))||(action!=='connect'&&!accountId))
      return reply({error:'Invalid request'},400)
    const actor=data.user.id
    if(!await rpc<boolean>('cfa_publishing_role',{p_brand:brandId,p_actor:actor}))return reply({error:'Publishing access required'},403)
    if(action==='analytics') {
      const readiness=await server.from('analytics_provider_config').select('readiness').eq('platform','youtube').maybeSingle()
      if(!readiness.data||Deno.env.get('CFA_ENABLE_YOUTUBE_ANALYTICS')!=='true')
        return reply({error:'Analytics consent is disabled in this environment'},503)
      const account=await server.from('social_accounts').select('id').eq('brand_id',brandId).eq('id',accountId)
        .eq('platform','youtube').maybeSingle()
      if(!account.data)return reply({error:'Channel unavailable'},404)
      return reply({url:await start(brandId,actor,accountId,true)})
    }
    if(action==='connect') {
      const readiness=await server.from('publishing_provider_config').select('readiness').eq('platform','youtube').maybeSingle()
      if(!['development_testing','staging_verified','available'].includes(readiness.data?.readiness??''))
        return reply({error:'YouTube OAuth is not configured'},503)
      return reply({url:await start(brandId,actor,accountId)})
    }
    if(typeof accountId!=='string')return reply({error:'Channel required'},400)
    if(action==='disconnect') {
      if(!await rpc<boolean>('cfa_social_connection_update',{p_brand:brandId,p_actor:actor,p_account:accountId,p_action:'disconnect'}))
        return reply({error:'Channel unavailable'},404)
    } else await testConnection(brandId,actor,accountId)
    return reply({confirmed:true})
  } catch(error) {
    return reply({error:error instanceof ProviderError&&error.code==='expired'?'Reconnect the channel and try again.':
      'The connection could not be confirmed. Verify permissions and configuration.'},502)
  }
})
