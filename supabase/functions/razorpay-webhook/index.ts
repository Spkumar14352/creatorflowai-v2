import { releaseAllowsTestBilling } from '../_shared/release-access.ts'
import {subscriptionEnvelope} from '../_shared/razorpay-subscriptions.ts'
import {createClient} from 'npm:@supabase/supabase-js@2.119.2'
import {envelope,fingerprint,readBody,testMode,validSignature} from '../_shared/razorpay.ts'

const url=Deno.env.get('SUPABASE_URL')??''
const client=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
Deno.serve(async(request)=>{
  if(request.method!=='POST')return new Response(null,{status:405})
  const secret=Deno.env.get('RAZORPAY_WEBHOOK_SECRET')
  if(Deno.env.get('CFA_ENABLE_BILLING')!=='true'||!secret||!testMode(Deno.env.get('CFA_BILLING_MODE'),Deno.env.get('RAZORPAY_KEY_ID')))
    return new Response(null,{status:503})
  const eventId=request.headers.get('x-razorpay-event-id')
  if(!eventId||!(/^[A-Za-z0-9_:-]{4,150}$/.test(eventId)))return new Response(null,{status:400})
  try {
    const bytes=await readBody(request,262144)
    if(!await validSignature(secret,bytes,request.headers.get('x-razorpay-signature')))
      return new Response(null,{status:401})
    if(!await releaseAllowsTestBilling(client,url))return new Response(null,{status:503})
    const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    const subscription=subscriptionEnvelope(payload)
    if(subscription){
      if(Deno.env.get('CFA_ENABLE_TEST_SUBSCRIPTIONS')!=='true')return new Response(null,{status:503})
      const {data,error}=await client.rpc('cfa_test_subscription_ingest',{p_event:eventId,p_hash:await fingerprint(bytes),
        p_type:subscription.type,p_subscription:subscription.subscription,p_payment:subscription.payment})
      return new Response(null,{status:error?503:data?204:409})
    }
    const event=envelope(payload)
    if(!event)return new Response(null,{status:204})
    const {data,error}=await client.rpc('cfa_billing_ingest',{p_event:eventId,p_hash:await fingerprint(bytes),
      p_type:event.type,p_order:event.order,p_payment:event.payment,p_refund:event.refund})
    if(error)return new Response(null,{status:503})
    return new Response(null,{status:data?204:409})
  } catch {
    return new Response(null,{status:400})
  }
})
