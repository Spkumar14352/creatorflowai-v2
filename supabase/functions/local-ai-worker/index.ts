import {createClient} from 'npm:@supabase/supabase-js@2.119.2'
import {readJson} from '../_shared/request-body.ts'

const url=Deno.env.get('SUPABASE_URL')!
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const backend=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}})
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

Deno.serve(async(request)=>{
 const reply=(status:number,data:unknown)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
 if(request.method!=='POST'||request.headers.has('Origin'))return reply(403,{error:'Worker requests only'})
 if(Deno.env.get('CFA_ENABLE_LOCAL_AI_WORKERS')!=='true')return reply(503,{error:'Local AI disabled'})
 const token=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
 if(!token)return reply(401,{error:'Worker credential required'})
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))
 const hash=Array.from(new Uint8Array(bytes),(byte)=>byte.toString(16).padStart(2,'0')).join('')
 const input=await readJson(request,64000).catch(()=>null)
 if(!input||typeof input!=='object'||Array.isArray(input))return reply(400,{error:'Invalid worker request'})
 const value=input as Record<string,unknown>
 if(value.action==='claim'&&typeof value.model==='string'&&/^[A-Za-z0-9_.:/-]{1,120}$/.test(value.model)){
   const result=await backend.rpc('cfa_ai_claim_text',{p_model:value.model,p_worker_hash:hash})
   return result.error?reply(403,{error:'Worker claim unavailable'}):reply(200,result.data)
 }
 if(value.action==='finish'&&typeof value.id==='string'&&uuid.test(value.id)&&typeof value.lease==='string'&&uuid.test(value.lease)
  &&['completed','failed'].includes(String(value.outcome))){
   const result=await backend.rpc('cfa_ai_finish_text',{p_job:value.id,p_lease:value.lease,p_worker_hash:hash,
    p_plan:value.plan??null,p_reference:null,p_input:value.input??null,p_output:value.output??null,p_outcome:value.outcome})
   return result.error?reply(403,{error:'Worker result unavailable'}):reply(200,{draft:result.data})
 }
 return reply(400,{error:'Unknown worker request'})
})
