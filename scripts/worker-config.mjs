const google=['GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','CFA_GOOGLE_REDIRECT_URL','CFA_PUBLISHING_VAULT_KEY']
const billing=['RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET']
export const connection=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY']
export const lanes={
  scene:{file:'scene-production',commands:[['claim'],['poll-pending']],env:['REPLICATE_API_TOKEN'],interval:30000},
  assistant:{file:'assistant',commands:[['claim']],env:['OPENAI_ASSISTANT_MODEL','OPENAI_API_KEY'],interval:20000},
  byok:{file:'byok-text',commands:[[]],env:['CFA_BYOK_OPENAI_MODEL'],flag:'CFA_ENABLE_OPENAI_BYOK_EXECUTION',interval:20000},
  agents:{file:'agents',commands:[['recover'],['claim']],env:[],flag:'CFA_ENABLE_AGENT_WORKER',interval:15000},
  media:{file:'media-processing',commands:[[]],env:[],interval:30000},
  render:{file:'timeline-render',commands:[['claim'],['profile-claim']],env:['CFA_RENDER_PROFILES'],interval:30000},
  publishing:{file:'publishing',commands:[['poll'],['claim']],env:google,flag:'CFA_ENABLE_YOUTUBE_WORKER',interval:60000},
  analytics:{file:'analytics',commands:[['recover'],['claim']],env:google,flag:'CFA_ENABLE_YOUTUBE_ANALYTICS',interval:60000},
  billing:{file:'billing',commands:[['recover'],['claim']],env:billing,flag:'CFA_ENABLE_BILLING',interval:45000},
  factory:{file:'factory',commands:[[]],env:['CFA_RELEASE_ENV','CFA_EXPECTED_SUPABASE_ORIGIN'],flag:'CFA_ENABLE_FACTORY_SCHEDULER',interval:60000},
  operations:{file:'operations',commands:[['scan']],env:['CFA_OPERATIONS_WORKER_ID','CFA_OPERATIONS_WORKER_TOKEN'],flag:'CFA_ENABLE_OPERATIONS',interval:90000},
}
export function workerConfiguration(env) {
  const names=[...new Set((env.CFA_WORKER_LANES??'').split(',').map((value)=>value.trim()).filter(Boolean))]
  if(names.some((name)=>!Object.hasOwn(lanes,name)))throw new Error('Unknown lane in CFA_WORKER_LANES')
  return names.map((name)=>{
    const lane=lanes[name]
    const missing=[...connection,...lane.env].filter((key)=>!env[key])
    if(lane.flag&&env[lane.flag]!=='true')missing.push(lane.flag)
    if(name==='factory'&&env.CFA_RELEASE_ENV!=='staging')missing.push('Staging release environment')
    if(name==='billing'&&(env.CFA_BILLING_MODE!=='test'||!env.RAZORPAY_KEY_ID?.startsWith('rzp_test_')))missing.push('CFA_BILLING_MODE')
    if(name==='publishing'&&env.CFA_YOUTUBE_ALLOW_NONPRIVATE==='true')missing.push('Private-only publishing policy')
    if(name==='byok'&&!Object.keys(env).some((key)=>/^CFA_BYOK_VAULT_KEY_V\d+$/.test(key)&&env[key]))missing.push('CFA_BYOK_VAULT_KEY_V<n>')
    const interval=Number(env['CFA_WORKER_INTERVAL_'+name.toUpperCase()+'_MS']??lane.interval)
    if(!Number.isInteger(interval)||interval<5000||interval>3600000)throw new Error('Worker interval must be between 5000 and 3600000 ms')
    return {name,...lane,interval,missing}
  })
}
