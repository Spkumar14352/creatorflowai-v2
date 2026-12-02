import { releaseUserAllowed } from '../_shared/release-access.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import { readJson } from '../_shared/request-body.ts'

function required(name: string) {
  const value=Deno.env.get(name)
  if(!value)throw new Error('Missing '+name)
  return value
}
const endpoint=required('SUPABASE_URL')
const publicKey=required('SUPABASE_ANON_KEY')
const serverKey=required('SUPABASE_SERVICE_ROLE_KEY')
const origins=new Set(required('CFA_STUDIO_ORIGINS').split(',').map((origin)=>origin.trim()))
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const server=createClient(endpoint,serverKey,options)
const storage=server.storage.from('cfa-private-media')
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const validId=(value:unknown):value is string=>typeof value==='string'&&uuid.test(value)

Deno.serve(async(request)=>{
  const origin=request.headers.get('Origin')
  if(origin&&!origins.has(origin))return new Response(null,{status:403})
  const headers=new Headers({'Vary':'Origin','Cache-Control':'no-store','Content-Type':'application/json',
    'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS'})
  if(origin)headers.set('Access-Control-Allow-Origin',origin)
  const reply=(status:number,body:object)=>new Response(JSON.stringify(body),{status,headers})
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers})
  if(request.method!=='POST')return reply(405,{error:'Unsupported method'})
  if(Deno.env.get('CFA_ENABLE_RESUMABLE_MEDIA')!=='true')return reply(503,{error:'Resumable media is unavailable'})
  try {
    const token=request.headers.get('Authorization')
    if(!token?.startsWith('Bearer '))return reply(401,{error:'Sign in required'})
    const auth=await createClient(endpoint,publicKey,options).auth.getUser(token.slice(7))
    if(auth.error||!auth.data.user)return reply(401,{error:'Sign in required'})
    if(!await releaseUserAllowed(server,auth.data.user.id))return reply(403,{error:'Release access unavailable'})
    const input=await readJson(request,4096).catch(()=>null)
    if(!input||typeof input!=='object'||Array.isArray(input))return reply(400,{error:'Invalid upload request'})
    const {brandId,id,action,filename,mime,bytes}=input as Record<string,unknown>
    if(!validId(brandId)||!validId(id)||!['initialize','queue','cancel'].includes(String(action))||
      (action==='initialize'&&(typeof filename!=='string'||typeof mime!=='string'||typeof bytes!=='number'||!Number.isSafeInteger(bytes)))) {
      return reply(400,{error:'Invalid upload request'})
    }
    if(action==='queue') {
      const path=await server.rpc('cfa_large_media_status',{p_actor:auth.data.user.id,p_brand:brandId,p_id:id})
      if(path.error||!path.data)return reply(404,{error:'Upload session unavailable'})
      if(path.data.state==='initialized') {
        const object=await storage.info(path.data.path)
        if(object.error||!object.data||object.data.size!==path.data.bytes)
          return reply(409,{error:'Completed upload of the declared size is required'})
      }
    }
    let tus:URL|null=null
    if(action==='initialize'){
      tus=new URL(required('CFA_STORAGE_TUS_ENDPOINT'))
      const project=new URL(endpoint)
      const direct=project.hostname.replace(/\.supabase\.co$/,'.storage.supabase.co')
      if(tus.protocol!=='https:'||!new Set([project.hostname,direct]).has(tus.hostname)||tus.port||
        tus.username||tus.password||tus.search||tus.hash||tus.pathname!=='/storage/v1/upload/resumable')
        return reply(503,{error:'Resumable transport unavailable'})
      const bucket=await server.storage.getBucket('cfa-private-media')
      if(bucket.error||!bucket.data||bucket.data.public||!Number.isSafeInteger(bucket.data.file_size_limit)||
        Number(bucket.data.file_size_limit)>67108864||Number(bucket.data.file_size_limit)<Number(bytes))
        return reply(503,{error:'Private bucket upload limits require configuration'})
    }
    const result=await server.rpc('cfa_large_media_control',{p_actor:auth.data.user.id,p_brand:brandId,p_id:id,p_action:action,
      p_filename:action==='initialize'?filename:null,p_mime:action==='initialize'?mime:null,p_bytes:action==='initialize'?bytes:null})
    if(result.error||!result.data)return reply(result.error?.code==='42501'?403:409,{error:'Upload allocation unavailable'})
    if(action!=='initialize')return reply(200,{id,state:result.data.state})
    if(!tus)return reply(503,{error:'Resumable transport unavailable'})
    const signed=await storage.createSignedUploadUrl(result.data.path,{upsert:false})
    if(signed.error||!signed.data)return reply(503,{error:'Resumable transport unavailable'})
    return reply(200,{id,endpoint:tus.href,path:result.data.path,signature:signed.data.token})
  } catch {
    return reply(502,{error:'Upload service unavailable'})
  }
})
