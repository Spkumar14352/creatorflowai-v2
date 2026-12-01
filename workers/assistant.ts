import { createClient } from '@supabase/supabase-js'
import { createAssistantAdapter } from './openai-assistant.ts'

function required(name:string) {
  const value=process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

const server=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
const model=required('OPENAI_ASSISTANT_MODEL')
const send=createAssistantAdapter(required('OPENAI_API_KEY'),model)

async function rpc<T>(name:string,args:object={}) {
  const {data,error}=await server.rpc(name,args)
  if(error)throw new Error(`${name} failed (database code ${error.code})`)
  return data as T
}

type Work={id:string;model:string;format:string;language:string;prompt:string;research:unknown;history:unknown}
async function claim() {
  const job=await rpc<Work|null>('cfa_claim_assistant',{p_model:model})
  if(!job){console.log('No queued assistant requests.');return}
  if(job.model!==model) {
    await rpc('cfa_close_assistant',{p_job:job.id,p_actual:0,p_plan:null})
    throw new Error(`Job ${job.id} used an unconfigured model. No provider call made.`)
  }
  const {data:quote,error}=await server.from('credit_ledger').select('reserved_delta')
    .eq('idempotency_key','production:reserve:'+job.id).single()
  if(error||!quote)throw new Error(`Job ${job.id} has no confirmed reservation`)
  try {
    const outcome=await send({...job,recent:job.history})
    try { await rpc('cfa_report_scene',{p_job:job.id,p_external_ref:outcome.reference}) }
    catch { throw new Error(`Record provider reference ${outcome.reference} for ${job.id} before reconciliation.`) }
    await rpc('cfa_close_assistant',{p_job:job.id,p_actual:quote.reserved_delta,p_plan:outcome.parse()})
    console.log(`Job ${job.id} saved a structured draft.`)
  } catch (failure) {
    console.error(`Job ${job.id} needs operator reconciliation. Do not automatically resubmit it.`)
    throw failure
  }
}

const [action,id,actual]=process.argv.slice(2)
try {
  if(action==='claim')await claim()
  else if(action==='reconcile'&&id&&actual!==undefined&&/^\d+(?:\.\d{1,6})?$/.test(actual)) {
    await rpc('cfa_close_assistant',{p_job:id,p_actual:actual,p_plan:null})
    console.log('Closed using the operator-verified credit amount.')
  } else throw new Error('Use claim or reconcile JOB_UUID VERIFIED_CREDITS')
} catch (failure) {
  console.error(failure instanceof Error?failure.message:'Assistant worker failed')
  process.exitCode=1
}
