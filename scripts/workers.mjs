import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {createClient} from '@supabase/supabase-js'
import {assertReleaseIdentity,releaseEnvironment} from './release-environment.mjs'
import {workerConfiguration} from './worker-config.mjs'

const log=(event,detail={})=>console.log(JSON.stringify({time:new Date().toISOString(),event,...detail}))

function invoke(file,args) {
  return new Promise((resolve)=>{
    const child=spawn(process.execPath,['workers/'+file+'.ts',...args],{shell:false,windowsHide:true,stdio:'ignore'})
    let timedOut=false
    const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL')},file==='timeline-render'||file==='media-processing'?540000:180000)
    child.once('error',()=>{clearTimeout(timer);resolve('failure')})
    child.once('exit',(code)=>{clearTimeout(timer);resolve(timedOut?'timeout':code===0?'success':'failure')})
  })
}

async function main() {
  const config=workerConfiguration(process.env)
  if(process.argv[2]==='config'){
    log('configuration',{lanes:config.map(({name,missing,interval})=>({name,missing,interval}))})
    return
  }
  const url=process.env.SUPABASE_URL
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY
  if(!url||!secret)throw new Error('Worker database configuration required')
  const expected=releaseEnvironment(process.env)
  const client=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
  const rpc=async(name,args={})=>{
    const {data,error}=await client.rpc(name,args).abortSignal(AbortSignal.timeout(15000))
    if(error)throw new Error('Scheduler database request failed')
    return data
  }
  if(expected)assertReleaseIdentity(expected,await rpc('cfa_release_identity'))
  if(process.argv[2]==='status'){log('database_status',{lanes:await rpc('cfa_scheduler_status')});return}
  if(process.argv[2]!=='start')throw new Error('Use workers config, status, or start')
  if(!config.length||config.some(({missing})=>missing.length))throw new Error('Run workers config to review required environment settings')
  const concurrency=Number(process.env.CFA_WORKER_CONCURRENCY??1)
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>4)throw new Error('Worker concurrency must be between 1 and 4')
  let stopping=false
  const stop=()=>{stopping=true}
  process.on('SIGINT',stop)
  process.on('SIGTERM',stop)
  const active=new Map()
  const due=new Map(config.map(({name})=>[name,0]))
  const id=randomUUID()
  async function schedule(lane) {
    const args={p_lane:lane.name,p_holder:id}
    const tracking=randomUUID()
    try {
      if(stopping||!await rpc('cfa_scheduler_acquire',args))return
      const start=Date.now()
      let outcome='success'
      for(const command of lane.commands) {
        if(stopping)break
        const code=await invoke(lane.file,command)
        if(code!=='success'){outcome=code;break}
      }
      const elapsed=Math.max(0,Date.now()-start)
      const accepted=await rpc('cfa_scheduler_finish',{...args,p_outcome:outcome,p_ms:elapsed})
      log('worker_observation',{lane:lane.name,tracking,outcome,elapsed,persisted:accepted===true})
    } catch {log('scheduler_database_unavailable',{lane:lane.name,tracking})}
    finally {due.set(lane.name,Date.now()+lane.interval)}
  }
  log('supervisor_started',{concurrency,lanes:config.map(({name})=>name)})
  while(!stopping) {
    for(const lane of config) {
      if(stopping||active.size>=concurrency)break
      if(active.has(lane.name)||Date.now()<due.get(lane.name))continue
      active.set(lane.name,schedule(lane).finally(()=>active.delete(lane.name)))
    }
    await delay(500)
  }
  await Promise.all(active.values())
  log('supervisor_stopped')
}
try {await main()} catch(error) {console.error(error instanceof Error?error.message:'Supervisor unavailable');process.exitCode=1}
