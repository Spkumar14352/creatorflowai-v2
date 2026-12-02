import {existsSync,statfsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {workerConfiguration} from './worker-config.mjs'

const has=(binary)=>spawnSync(binary,['-version'],{stdio:'ignore',timeout:5000,windowsHide:true}).status===0
const disk=statfsSync(tmpdir())
const url=process.env.SUPABASE_URL??process.env.VITE_SUPABASE_URL
let supabase='Configuration required'
if(url){
  try {
    const response=await fetch(new URL('/auth/v1/health',url),{redirect:'error',signal:AbortSignal.timeout(5000)})
    supabase='HTTP '+response.status+' reachable'
  } catch {supabase='Connection failed'}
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
console.log(JSON.stringify({node:process.version,node24:version===24,ffmpeg,ffprobe,
 temporaryFreeBytes:disk.bavail*disk.bsize,
 fonts:Object.fromEntries(['CFA_RENDER_FONT','CFA_RENDER_FONT_TE','CFA_RENDER_FONT_HI','CFA_RENDER_FONT_TA']
  .map((key)=>[key,Boolean(process.env[key]&&existsSync(process.env[key]))])),
 supabase,local,lanes},null,2))
if(version!==24||lanes.some(({missing})=>missing.length)||((!ffmpeg||!ffprobe)&&lanes.some(({name})=>['media','render','publishing','scene'].includes(name))))process.exitCode=1
