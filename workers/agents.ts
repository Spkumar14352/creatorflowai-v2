import { createClient } from '@supabase/supabase-js'
import type { AnalyticsEvidence } from './analytics/agent.ts'
import { execute,type AgentWork } from './agents/executor.ts'

function required(key:string) {
  const value=process.env[key]
  if(!value)throw new Error('Missing '+key)
  return value
}

if(process.env.CFA_ENABLE_AGENT_WORKER!=='true')throw new Error('Agent worker is disabled')
const server=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
async function rpc<T>(name:string,args:Record<string,unknown>={}) {
  const {data,error}=await server.rpc(name,args).abortSignal(AbortSignal.timeout(10000))
  if(error)throw new Error(name+' failed')
  return data as T
}
async function claim() {
  const work=await rpc<AgentWork|null>('cfa_agent_claim')
  if(!work){console.log('No eligible agent tasks.');return}
  let output=null
  let failure=null
  try {
    if (work.spec.role==='analytics')work.analytics=await rpc<AnalyticsEvidence>('cfa_analytics_agent_input',{
      p_task:work.id,p_lease:work.lease,
    })
    output=execute(work)
  }
  catch(error) {
    failure=error instanceof Error&&['unsupported_agent','invalid_output'].includes(error.message)?error.message:'execution_failed'
  }
  const result=await rpc<string>('cfa_agent_finish',{p_id:work.id,p_lease:work.lease,p_artifact:output,p_error:failure})
  console.log('Agent task '+work.id+' · '+result)
}
try {
  const command=process.argv[2]
  if(command==='claim')await claim()
  else if(command==='recover')console.log('Recovered expired task leases: '+await rpc<number>('cfa_agent_recover'))
  else throw new Error('Use claim or recover')
} catch(error) {
  console.error(error instanceof Error?error.message:'Agent worker failed')
  process.exitCode=1
}
