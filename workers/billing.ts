import {createClient} from '@supabase/supabase-js'
import {bind,razorpay,testMode,uuidPattern,verifyAndRecord,type Purchase,type Rpc} from '../supabase/functions/_shared/razorpay.ts'

function required(name:string) {
  const value=process.env[name]
  if(!value)throw new Error('Missing '+name)
  return value
}
const key=process.env.RAZORPAY_KEY_ID
if(process.env.CFA_ENABLE_BILLING!=='true'||!key||!testMode(process.env.CFA_BILLING_MODE,key))
  throw new Error('Only explicitly enabled Razorpay test mode is supported')
const client=createClient(required('SUPABASE_URL'),required('SUPABASE_SERVICE_ROLE_KEY'),{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
})
const provider=razorpay(key,required('RAZORPAY_KEY_SECRET'))
const rpc:Rpc=async(name,args={})=>{
  const {data,error}=await client.rpc(name,args).abortSignal(AbortSignal.timeout(10000))
  if(error)throw new Error('Database operation could not be confirmed')
  return data
}
type Event={event_id:string;lease:string;event_type:string;provider_order_id:string|null;
  provider_payment_id:string|null;provider_refund_id:string|null}
const get=(id:string|null,order:string|null=null)=>rpc<Purchase|null>('cfa_billing_order',{p_id:id,p_external:order})

async function resolve(id:string) {
  let purchase=await get(id)
  if(!purchase)throw new Error('Order unavailable')
  if(!purchase.provider_order_id) {
    const remote=await provider.byReceipt(purchase.receipt)
    if(!remote||!await bind(rpc,purchase,remote))throw new Error('No unique matching provider order. Preserve this purchase for review.')
    purchase=await get(id)
  }
  if(!purchase?.provider_order_id)throw new Error('Provider order unavailable')
  return purchase
}
async function reconcile(purchase:Purchase,expected?:string|null,refundId?:string|null) {
  const order=purchase.provider_order_id
  if(!order)throw new Error('Order binding unavailable')
  const payments=expected?[await provider.payment(expected)]:await provider.payments(order)
  if(payments.some((payment)=>payment.order!==order)) {
    await rpc('cfa_billing_hold',{p_id:purchase.id,p_code:'association_mismatch'})
    return 'review'
  }
  let state=purchase.state
  const paid=payments.filter((payment)=>['captured','refunded'].includes(payment.status))
  if(paid.length>1){
    await rpc('cfa_billing_hold',{p_id:purchase.id,p_code:'association_mismatch'})
    return 'review'
  }
  for(const payment of paid.length?paid:payments.slice(-1)) {
    state=await verifyAndRecord(rpc,provider,purchase,payment.id)
    if(payment.refunded>0&&['verified','partial_refund','refunded','refund_review'].includes(state)) {
      const refunds=await provider.refunds(payment.id)
      const processed=refunds.filter((refund)=>refund.status==='processed')
      if(refundId&&!processed.some((refund)=>refund.id===refundId))return 'retry'
      if(processed.reduce((total,refund)=>total+refund.amount,0)!==payment.refunded||
        processed.some((refund)=>refund.currency!==purchase.currency))return 'retry'
      for(const refund of processed)state=await rpc('cfa_billing_refund',{p_id:purchase.id,p_payment:payment.id,
        p_refund:refund.id,p_amount:refund.amount,p_currency:refund.currency})
    } else if(refundId&&state!=='reconciliation_required')return 'retry'
  }
  if(['reconciliation_required','refund_review'].includes(state))return 'review'
  return 'completed'
}
async function claim() {
  const event=await rpc<Event|null>('cfa_billing_claim_event')
  if(!event){console.log('No billing event due.');return}
  let result='retry'
  try {
    const payment=event.provider_payment_id?await provider.payment(event.provider_payment_id):null
    const order=payment?.order??event.provider_order_id
    let local=order&&(!event.provider_order_id||event.provider_order_id===order)?await get(null,order):null
    if(!local&&order&&(!event.provider_order_id||event.provider_order_id===order)) {
      const confirmed=await provider.order(order)
      const fragment=confirmed.receipt.match(/^cfa_([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/)
      const candidate=fragment?await get(fragment.slice(1).join('-')):null
      if(candidate&&await bind(rpc,candidate,confirmed))local=await get(candidate.id)
    }
    if(local) {
      if(event.event_type==='payment.dispute.created') {
        await rpc('cfa_billing_hold',{p_id:local.id,p_code:'dispute'})
        result='review'
      } else result=await reconcile(local,payment?.id,event.provider_refund_id)
    }
  } catch {
    console.error('Billing event needs retry or operator review.')
  }
  if(!await rpc<boolean>('cfa_billing_close_event',{p_event:event.event_id,p_lease:event.lease,p_outcome:result}))
    throw new Error('Billing event lease could not be confirmed')
  console.log('Billing event · '+result)
}
try {
  const [command,id]=process.argv.slice(2)
  if(command==='claim')await claim()
  else if(command==='recover')console.log('Recovered webhook leases: '+await rpc<number>('cfa_billing_recover'))
  else if(command==='reconcile'&&id&&uuidPattern.test(id))console.log('Billing order · '+await reconcile(await resolve(id)))
  else throw new Error('Use claim, recover, or reconcile PURCHASE_UUID')
} catch(error) {
  console.error(error instanceof Error?error.message:'Billing reconciliation failed')
  process.exitCode=1
}
