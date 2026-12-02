import {createOllama} from './ollama.ts'
import {boundedJson,type TextRequest,type TextResult} from './text-execution.ts'

async function run() {
 const origin=new URL(process.env.CFA_LOCAL_WORKER_SUPABASE_URL??'')
 if(origin.protocol!=='https:'||origin.pathname!=='/'||origin.username||origin.password||origin.search||origin.hash)
  throw new Error('Configure the HTTPS origin of the V2 project')
 const token=process.env.CFA_LOCAL_WORKER_TOKEN??''
 if(!/^[a-f0-9]{64}$/.test(token))throw new Error('Configure a scoped worker token')
 const model=process.env.CFA_OLLAMA_MODEL??''
 const local=createOllama(model,process.env.CFA_OLLAMA_URL)
 if(!await local.installed())throw new Error('Configured Ollama model is not in the installed inventory')
 const endpoint=new URL('/functions/v1/local-ai-worker',origin)
 async function send(body:object) {
   const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
     headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
   if(!response.ok)throw new Error('Worker request unavailable')
   return boundedJson(response)
 }
 const work=await send({action:'claim',model}) as (TextRequest & {id:string;lease:string;mode:string})|null
 if(!work)return
 let result:TextResult|undefined
 let plan
 try {
   if(work.mode!=='local'||work.model!==model)throw new Error('Invalid scoped claim')
   result=await local.execute(work)
   plan=result.parse()
 } catch {
   // Invalid or incomplete model responses do not create a draft.
 }
 await send({action:'finish',id:work.id,lease:work.lease,outcome:plan?'completed':'failed',plan:plan??null,
  input:result?.usage?.input??null,output:result?.usage?.output??null})
 console.log(plan?'Submitted validated local draft.':'Local model finished without a valid structured draft.')
}

try {await run()} catch {console.error('Local worker stopped. Verify TLS, registration and the installed model.');process.exitCode=1}
