import { releaseUserAllowed } from '../_shared/release-access.ts'
import {readJson} from '../_shared/request-body.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.119.2'
import {vault} from '../_shared/google-publishing.ts'
import {object,uuidPattern} from '../_shared/razorpay.ts'
import {binding,supported,validAvatar,verifyProvider} from '../_shared/provider-settings.ts'

const url=Deno.env.get('SUPABASE_URL')??''
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
const server=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{auth})
const caller=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')??'',{auth})
const origins=new Set((Deno.env.get('CFA_STUDIO_ORIGINS')??'').split(',').map((entry)=>entry.trim()))
async function rpc<T>(name:string,args:Record<string,unknown>) {
  const {data,error}=await server.rpc(name,args)
  if(error)throw new Error('Settings operation unavailable')
  return data as T
}
type Protected={wrapped:string|null;revision:number;key_version:number}
function keyFor(version:number) {
  const key=Deno.env.get('CFA_BYOK_VAULT_KEY_V'+version)
  const normalize=(value:string)=>value.replaceAll('-','+').replaceAll('_','/').replace(/=+$/,'')
  if(!key||normalize(key)===normalize(Deno.env.get('CFA_PUBLISHING_VAULT_KEY')??''))throw new Error('Separate BYOK vault key required')
  return vault(key)
}
Deno.serve(async(request)=>{
  const origin=request.headers.get('Origin')
  const headers=new Headers({'Cache-Control':'no-store',Vary:'Origin'})
  const reply=(body:object,status=200)=>Response.json(body,{status,headers})
  if(!origin||!origins.has(origin))return reply({error:'Origin denied'},403)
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
    const value=object(await readJson(request,180000).catch(()=>null))
    if(!value)return reply({error:'Invalid input'},400)
    const actor=data.user.id
    if(value.action==='avatar') {
      if(value.image!==null&&(typeof value.image!=='string'||!validAvatar(value.image)))return reply({error:'Invalid profile image'},400)
      await rpc('cfa_settings_avatar',{p_actor:actor,p_image:value.image})
      return reply({confirmed:true})
    }
    const {workspace,provider,revision,action}=value
    if(typeof workspace!=='string'||!uuidPattern.test(workspace)||!supported(provider)||
      typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0||revision>=2147483647||
      typeof action!=='string'||!['save','verify','disable','delete'].includes(action))return reply({error:'Invalid provider operation'},400)
    const args={p_workspace:workspace,p_actor:actor,p_provider:provider}
    const expected={...args,p_expected:revision}
    if(action==='disable'||action==='delete') {
      await rpc('cfa_settings_credential_write',{...expected,p_action:action})
      return reply({confirmed:true})
    }
    if(!await rpc<boolean>('cfa_settings_provider_gate',args))return reply({error:'Workspace access or provider rate limit'},403)
    if(Deno.env.get('CFA_ENABLE_BYOK_SETTINGS')!=='true')return reply({error:'Provider settings require staging configuration'},503)
    if(action==='save') {
      const key=value.key
      const version=Number(Deno.env.get('CFA_BYOK_ACTIVE_KEY_VERSION')??'1')
      if(typeof key!=='string'||!/^[-_a-zA-Z0-9]{16,512}$/.test(key)||!Number.isSafeInteger(version)||version<1||version>99)
        return reply({error:'Invalid credential or vault configuration'},400)
      const protectedValue=await keyFor(version)
      await rpc('cfa_settings_credential_write',{...expected,p_action:'save',p_key_version:version,
        p_wrapped:await protectedValue.seal(key,binding(workspace,provider,revision+1,version))})
      return reply({confirmed:true})
    }
    const row=await rpc<Protected|null>('cfa_settings_credential_read',args)
    if(!row?.wrapped||row.revision!==revision)return reply({error:'Save a current credential before verification'},409)
    const protectedValue=await keyFor(row.key_version)
    const key=await protectedValue.open<string>(row.wrapped,binding(workspace,provider,revision,row.key_version))
    const state=await verifyProvider(provider,key)
    if(!await rpc<boolean>('cfa_settings_credential_test',{...expected,p_state:state}))return reply({error:'Credential or workspace role changed'},409)
    return reply({confirmed:true,state})
  } catch {return reply({error:'Settings operation could not be confirmed. Refresh before retrying.'},502)}
})
