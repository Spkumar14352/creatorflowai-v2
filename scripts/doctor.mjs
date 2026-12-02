import {existsSync,statfsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {createClient} from '@supabase/supabase-js'
import {assertReleaseIdentity,releaseEnvironment} from './release-environment.mjs'
import {workerConfiguration} from './worker-config.mjs'

const has=(binary)=>spawnSync(binary,['-version'],{stdio:'ignore',timeout:5000,windowsHide:true}).status===0
const disk=statfsSync(tmpdir())
const url=process.env.SUPABASE_URL??process.env.VITE_SUPABASE_URL
let supabase='Configuration required'
let mismatch=false
if(url || process.env.CFA_RELEASE_ENV){
  try {
    const expected=releaseEnvironment({...process.env,SUPABASE_URL:url})
    if(expected){
      if(!process.env.SUPABASE_SERVICE_ROLE_KEY)supabase='Identity verification credentials required'
      else {
        const client=createClient(expected.origin,process.env.SUPABASE_SERVICE_ROLE_KEY,{
          auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
        })
        const {data,error}=await client.rpc('cfa_release_identity').abortSignal(AbortSignal.timeout(5000))
        if(error)throw new Error()
        assertReleaseIdentity(expected,data)
        supabase=expected.environment+' identity verified'
      }
    } else {
      const response=await fetch(new URL('/auth/v1/health',url),{redirect:'error',signal:AbortSignal.timeout(5000)})
      supabase=response.ok?'Local Auth reachable':'Local Auth unavailable'
    }
  } catch {supabase='Connection or release identity verification failed';mismatch=true}
}
let local='Configuration required'
try {
  const service=new URL(process.env.CFA_OLLAMA_URL??'http://127.0.0.1:11434')
  if(service.protocol==='http:'&&['127.0.0.1','[::1]'].includes(service.hostname)&&!service.username&&!service.password){
    const response=await fetch(new URL('/api/tags',service),{redirect:'error',signal:AbortSignal.timeout(2500)})
    if(response.ok){
      const data=await response.json()
      local={reachable:true,requestedModelPresent:Array.isArray(data.models)&&data.models.some((model)=>model.name===process.env.CFA_OLLAMA_MODEL)}
    }
  }
} catch {local='Unavailable'}
const version=Number(process.versions.node.split('.')[0])
const lanes=workerConfiguration(process.env).map(({name,missing})=>({name,missing}))
const ffmpeg=has('ffmpeg')
const ffprobe=has('ffprobe')
console.log(JSON.stringify({node:process.version,node24:version===24,npm:Boolean(process.env.npm_config_user_agent?.startsWith('npm/')),ffmpeg,ffprobe,
 publicVariables:Object.fromEntries(['VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY'].map((key)=>[key,Boolean(process.env[key])])),
 trustedVariables:Object.fromEntries(['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','CFA_EXPECTED_SUPABASE_ORIGIN'].map((key)=>[key,Boolean(process.env[key])])),
 billing:process.env.CFA_ENABLE_BILLING==='true'?(process.env.CFA_BILLING_MODE==='test'?'Test requested':'Incompatible mode'):'Disabled',
 publishing:process.env.CFA_ENABLE_YOUTUBE_WORKER==='true'?'YouTube requested':'Disabled',
 temporaryFreeBytes:disk.bavail*disk.bsize,
 fonts:Object.fromEntries(['CFA_RENDER_FONT','CFA_RENDER_FONT_TE','CFA_RENDER_FONT_HI','CFA_RENDER_FONT_TA']
  .map((key)=>[key,Boolean(process.env[key]&&existsSync(process.env[key]))])),
 supabase,local,lanes},null,2))
if(mismatch||(process.env.CFA_ENABLE_BILLING==='true'&&process.env.CFA_BILLING_MODE!=='test')||version!==24||lanes.some(({missing})=>missing.length)||((!ffmpeg||!ffprobe)&&lanes.some(({name})=>['media','render','publishing','scene'].includes(name))))process.exitCode=1
