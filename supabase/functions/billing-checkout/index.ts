import { releaseAllowsTestBilling, releaseUserAllowed } from '../_shared/release-access.ts'
import {readJson} from '../_shared/request-body.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.119.2'
import {bind,checkoutSignature,object,paymentPattern,razorpay,testMode,uuidPattern,verifyAndRecord,
  type Purchase,type Rpc} from '../_shared/razorpay.ts'

const url=Deno.env.get('SUPABASE_URL')??''
const service=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
const rpc:Rpc=async(name,args={})=>{
  const {data,error}=await service.rpc(name,args)
  if(error)throw new Error('The purchase state could not be confirmed')
  return data
}
const origins=new Set((Deno.env.get('CFA_STUDIO_ORIGINS')??'').split(',').map((item)=>item.trim()))

Deno.serve(async(request)=>{
  const origin=request.headers.get('Origin')
  const headers=new Headers({'Cache-Control':'no-store',Vary:'Origin'})
  const reply=(body:object,status=200)=>Response.json(body,{status,headers})
  if(!origin||!origins.has(origin))return reply({error:'Origin unavailable'},403)
  headers.set('Access-Control-Allow-Origin',origin)
  headers.set('Access-Control-Allow-Methods','POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers','authorization, apikey, x-client-info, content-type')
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers})
  if(request.method!=='POST')return reply({error:'Method unavailable'},405)
  const key=Deno.env.get('RAZORPAY_KEY_ID')
  const secret=Deno.env.get('RAZORPAY_KEY_SECRET')
  if(Deno.env.get('CFA_ENABLE_BILLING')!=='true'||!key||!secret||!testMode(Deno.env.get('CFA_BILLING_MODE'),key))
    return reply({error:'Razorpay test checkout configuration required'},503)

  const authorization=request.headers.get('Authorization')
  if(!authorization?.match(/^Bearer \S+$/i))return reply({error:'Sign in required'},401)
  const client=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')??'',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{headers:{Authorization:authorization}},
  })
  try {
    const {data,error}=await client.auth.getUser(authorization.slice(7))
    if(error||!data.user)return reply({error:'Sign in required'},401)
    if(!await releaseUserAllowed(service,data.user.id))return reply({error:'Release access unavailable'},403)
    if(!await releaseAllowsTestBilling(service,url))return reply({error:'Dedicated staging billing is required'},503)
    const input=object(await readJson(request,8192).catch(()=>null))
    if(!input||typeof input.workspace!=='string'||!uuidPattern.test(input.workspace)||typeof input.purchase!=='string'||
      !uuidPattern.test(input.purchase)||!['create','verify'].includes(String(input.action)))return reply({error:'Invalid purchase request'},400)
    const workspace=input.workspace
    const id=input.purchase
    if(!await rpc<boolean>('cfa_billing_role',{p_workspace:workspace,p_actor:data.user.id}))return reply({error:'Billing access required'},403)
    const provider=razorpay(key,secret)
    if(input.action==='create') {
      if(typeof input.catalog!=='string'||!uuidPattern.test(input.catalog))return reply({error:'Invalid catalog revision'},400)
      const begin=await client.rpc('cfa_billing_begin',{p_workspace:workspace,p_catalog:input.catalog,p_id:id})
      if(begin.error)return reply({error:begin.error.code==='54000'?'Checkout limit reached. Try again later.':'Catalog, wallet, or test checkout unavailable'},409)
      const local=await rpc<Purchase|null>('cfa_billing_claim_create',{p_id:id,p_actor:data.user.id})
      if(local) {
        try {
          if(!await bind(rpc,local,await provider.create(local)))throw new Error('Order mismatch')
        } catch {
          await rpc('cfa_billing_hold',{p_id:id,p_code:'creation_uncertain'})
          return reply({error:'Order is held for reconciliation. Do not create a replacement payment.'},409)
        }
      }
      const order=await rpc<Purchase|null>('cfa_billing_order',{p_id:id})
      if(!order||order.workspace_id!==workspace||!order.provider_order_id||!['awaiting_payment','payment_failed'].includes(order.state))
        return reply({error:'Checkout unavailable for this order. Check payment history.'},409)
      return reply({key,order:order.provider_order_id,amount:order.amount_minor,currency:order.currency})
    }
    const order=await rpc<Purchase|null>('cfa_billing_order',{p_id:id})
    if(!order||order.workspace_id!==workspace||!order.provider_order_id||typeof input.payment!=='string'||
      !paymentPattern.test(input.payment)||typeof input.signature!=='string'||
      !await checkoutSignature(secret,order.provider_order_id,input.payment,input.signature))
      return reply({error:'Payment signature or association could not be verified'},400)
    return reply({state:await verifyAndRecord(rpc,provider,order,input.payment)})
  } catch {
    return reply({error:'Payment state could not be confirmed. Check payment history and allow reconciliation.'},502)
  }
})
