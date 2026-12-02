import {object,paymentPattern,orderPattern,testMode} from './razorpay.ts'

const subscriptionPattern=/^sub_[A-Za-z0-9]{5,40}$/
const invoicePattern=/^inv_[A-Za-z0-9]{5,40}$/
const planPattern=/^plan_[A-Za-z0-9]{5,40}$/
const events=new Set(['subscription.authenticated','subscription.activated','subscription.charged','subscription.completed',
  'subscription.pending','subscription.halted','subscription.cancelled'])
const statuses=new Set(['created','authenticated','active','pending','halted','cancelled','completed','expired'])
const timestamp=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<4102444800
  ?new Date(value*1000).toISOString():null

export function subscriptionEnvelope(value:unknown) {
  const row=object(value)
  if(typeof row?.event!=='string'||!events.has(row.event))return null
  const payload=object(row.payload)
  const subscription=object(object(payload?.subscription)?.entity)?.id
  const payment=object(object(payload?.payment)?.entity)?.id
  if(typeof subscription!=='string'||!subscriptionPattern.test(subscription)||
    (payment!=null&&(typeof payment!=='string'||!paymentPattern.test(payment)))||
    (row.event==='subscription.charged'&&payment==null))throw new Error('Invalid subscription event')
  return {type:row.event,subscription,payment:typeof payment==='string'?payment:null}
}

export type SubscriptionTerms={id:string;external_plan:string;external_subscription:string|null;amount_minor:number;
  currency:string;cycle:'monthly'|'annual';total_cycles:number}

export function razorpaySubscriptions(key:string,secret:string,fetcher=fetch) {
  if(!testMode('test',key)||!secret)throw new Error('Test credentials required')
  async function call(path:string,body?:object) {
    const response=await fetcher('https://api.razorpay.com/v1/'+path,{
      method:body?'POST':'GET',headers:{Authorization:'Basic '+btoa(key+':'+secret),
        ...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(12000),
    })
    if(!response.ok)throw new Error('Subscription request could not be confirmed')
    return object(await response.json())
  }
  async function plan(terms:SubscriptionTerms) {
    if(!planPattern.test(terms.external_plan)||terms.currency!=='INR'||!Number.isSafeInteger(terms.amount_minor)||
      terms.amount_minor<100||!['monthly','annual'].includes(terms.cycle))throw new Error('Invalid test plan')
    const row=await call('plans/'+terms.external_plan)
    const item=object(row?.item)
    if(row?.id!==terms.external_plan||row.interval!==1||row.period!==(terms.cycle==='monthly'?'monthly':'yearly')||
      item?.amount!==terms.amount_minor||item.currency!==terms.currency)throw new Error('Test plan terms changed')
  }
  function observation(row:ReturnType<typeof object>,terms:SubscriptionTerms) {
    if(!row||typeof row.id!=='string'||!subscriptionPattern.test(row.id)||
      (terms.external_subscription!==null&&terms.external_subscription!==row.id)||row.plan_id!==terms.external_plan||
      row.quantity!==1||row.total_count!==terms.total_cycles||typeof row.status!=='string'||!statuses.has(row.status)) {
      throw new Error('Test subscription association mismatch')
    }
    return {id:row.id,state:row.status,start:timestamp(row.current_start),end:timestamp(row.current_end),
      renewal:timestamp(row.charge_at)}
  }
  return {
    async create(terms:SubscriptionTerms) {
      if(terms.external_subscription!==null||!Number.isInteger(terms.total_cycles)||terms.total_cycles<1||terms.total_cycles>120)
        throw new Error('Invalid subscription request')
      await plan(terms)
      const row=await call('subscriptions',{plan_id:terms.external_plan,quantity:1,total_count:terms.total_cycles,
        customer_notify:false,notes:{cfa_subscription:terms.id}})
      const result=observation(row,terms)
      if(result.state!=='created'||typeof row?.short_url!=='string'||
        !/^https:\/\/rzp\.io\/[A-Za-z0-9/_-]{1,100}$/.test(row.short_url))throw new Error('Authorization link unavailable')
      return {...result,url:row.short_url}
    },
    async recover(terms:SubscriptionTerms,id:string) {
      if(terms.external_subscription!==null||!subscriptionPattern.test(id))throw new Error('Recovery reference unavailable')
      await plan(terms)
      const row=await call('subscriptions/'+id)
      if(object(row?.notes)?.cfa_subscription!==terms.id)throw new Error('Original internal reference does not match')
      const result=observation(row,{...terms,external_subscription:id})
      const url=result.state==='created'&&typeof row?.short_url==='string'&&
        /^https:\/\/rzp\.io\/[A-Za-z0-9/_-]{1,100}$/.test(row.short_url)?row.short_url:null
      return {...result,url}
    },
    async observe(terms:SubscriptionTerms) {
      if(!terms.external_subscription||!subscriptionPattern.test(terms.external_subscription))throw new Error('Subscription ID unavailable')
      await plan(terms)
      return observation(await call('subscriptions/'+terms.external_subscription),terms)
    },
    async renewal(terms:SubscriptionTerms,paymentId:string) {
      if(!terms.external_subscription||!subscriptionPattern.test(terms.external_subscription)||!paymentPattern.test(paymentId))
        throw new Error('Invalid renewal references')
      const payment=await call('payments/'+paymentId)
      if(payment?.id!==paymentId||payment.status!=='captured'||payment.captured!==true||payment.amount_refunded!==0||
        payment.amount!==terms.amount_minor||payment.currency!==terms.currency||
        typeof payment.invoice_id!=='string'||!invoicePattern.test(payment.invoice_id)||
        typeof payment.order_id!=='string'||!orderPattern.test(payment.order_id))throw new Error('Payment needs reconciliation')
      const invoices=await call('invoices?'+new URLSearchParams({subscription_id:terms.external_subscription,payment_id:paymentId,count:'2'}))
      if(!Array.isArray(invoices?.items)||invoices.items.length!==1)throw new Error('Unique renewal invoice required')
      const invoice=object(invoices.items[0])
      const start=timestamp(invoice?.billing_start)
      const end=timestamp(invoice?.billing_end)
      if(invoice?.id!==payment.invoice_id||invoice?.payment_id!==paymentId||invoice.order_id!==payment.order_id||
        (invoice.subscription_id!=null&&invoice.subscription_id!==terms.external_subscription)||
        invoice.status!=='paid'||invoice.currency!==terms.currency||invoice.amount_paid!==terms.amount_minor||
        invoice.amount_due!==0||!start||!end||end<=start)throw new Error('Renewal invoice needs reconciliation')
      return {invoice:payment.invoice_id,order:payment.order_id,payment:paymentId,start,end}
    },
  }
}
