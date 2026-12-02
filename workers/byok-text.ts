import {createClient} from '@supabase/supabase-js'
import {createAssistantAdapter} from './openai-assistant.ts'
import {vault} from '../supabase/functions/_shared/google-publishing.ts'
import {binding} from '../supabase/functions/_shared/provider-settings.ts'
import type {TextRequest,TextResult} from './text-execution.ts'

type Work=TextRequest & {id:string;lease:string;mode:'byok';credential:{
  workspace:string;wrapped:string;revision:number;keyVersion:number
}}

function required(name:string) {
  const value=process.env[name]
  if(!value)throw new Error('Missing worker configuration')
  return value
}

async function run() {
  if(process.env.CFA_ENABLE_OPENAI_BYOK_EXECUTION!=='true')throw new Error('BYOK execution disabled')
  const model=required('CFA_BYOK_OPENAI_MODEL')
  const server=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  })
  const claim=await server.rpc('cfa_ai_claim_text',{p_model:model})
  if(claim.error)throw new Error('Text claim unavailable')
  if(!claim.data)return
  const work=claim.data as Work
  let sent=false
  let result:TextResult|undefined
  let plan
  try {
    const credential=work.credential
    if(work.mode!=='byok'||work.model!==model||!credential)throw new Error('Invalid scoped claim')
    const key=required('CFA_BYOK_VAULT_KEY_V'+credential.keyVersion)
    const signer=await vault(key)
    const token=await signer.open<string>(credential.wrapped,binding(credential.workspace,'openai',credential.revision,credential.keyVersion))
    if(typeof token!=='string'||!token.trim())throw new Error('Credential could not be opened')
    const gate=await server.rpc('cfa_ai_byok_dispatch_allowed',{p_job:work.id,p_lease:work.lease})
    if(gate.error||gate.data!==true)throw new Error('Credential authorization changed')
    sent=true
    result=await createAssistantAdapter(token,model)(work)
    const reported=await server.rpc('cfa_ai_report_openai',{p_job:work.id,p_lease:work.lease,p_reference:result.reference})
    if(reported.error)throw new Error('Provider result requires reconciliation')
    plan=result.parse()
  } catch {
    // A provider request that may have been submitted must never be repeated automatically.
  }
  const finished=await server.rpc('cfa_ai_finish_text',{p_job:work.id,p_lease:work.lease,p_worker_hash:null,
    p_plan:plan??null,p_outcome:plan?'completed':sent?'reconciliation':'failed',p_reference:result?.reference??null,
    p_input:result?.usage?.input??null,p_output:result?.usage?.output??null})
  if(finished.error)throw new Error('Text execution requires operator reconciliation')
  console.log(finished.data?'BYOK draft saved.':'BYOK execution closed without a draft.')
}

try {await run()} catch {console.error('BYOK worker could not complete this invocation.');process.exitCode=1}
