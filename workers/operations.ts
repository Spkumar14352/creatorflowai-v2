import {createClient} from '@supabase/supabase-js'
function required(key:string) {
  const value=process.env[key]
  if(!value)throw new Error('Missing '+key)
  return value
}
try {
  if(process.env.CFA_ENABLE_OPERATIONS!=='true')throw new Error('Operations worker is disabled')
  const client=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  })
  const identity={p_worker:required('CFA_OPERATIONS_WORKER_ID'),p_token:required('CFA_OPERATIONS_WORKER_TOKEN')}
  const [command,result='heartbeat']=process.argv.slice(2)
  if(command==='scan') {
    const scan=await client.rpc('cfa_platform_scan',identity).abortSignal(AbortSignal.timeout(15000))
    if(scan.error)throw new Error('Operational scan was not confirmed')
    console.log('Operational findings observed: '+scan.data)
  } else if(command!=='heartbeat'||!['heartbeat','success','failure'].includes(result)) throw new Error('Use scan or heartbeat [success|failure]')
  const checked=await client.rpc('cfa_platform_heartbeat',{...identity,p_result:command==='scan'?'success':result,p_runtime:process.version})
    .abortSignal(AbortSignal.timeout(15000))
  if(checked.error)throw new Error('Heartbeat was not confirmed')
  console.log(checked.data?'Worker observation recorded.':'Worker observation not accepted. Check registration or reporting interval.')
} catch(error) {
  console.error(error instanceof Error?error.message:'Operations worker failed')
  process.exitCode=1
}
