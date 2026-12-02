import {expect,it,vi} from 'vitest'
import {razorpaySubscriptions,subscriptionEnvelope,type SubscriptionTerms} from '../../supabase/functions/_shared/razorpay-subscriptions'

const terms:SubscriptionTerms={id:'fixture',external_plan:'plan_fixture01',external_subscription:'sub_fixture01',
  amount_minor:5000,currency:'INR',cycle:'monthly',total_cycles:6}
const payment={id:'pay_fixture01',status:'captured',captured:true,amount_refunded:0,
  amount:5000,currency:'INR',invoice_id:'inv_fixture01',order_id:'order_fixture01'}
const invoice={id:payment.invoice_id,payment_id:payment.id,order_id:payment.order_id,
  status:'paid',amount_paid:5000,amount_due:0,currency:'INR',billing_start:1760000000,billing_end:1762500000}

it('checks subscription invoices through the provider before accepting a captured renewal',async()=>{
 const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(payment))
   .mockResolvedValueOnce(Response.json({items:[invoice]}))
 const adapter=razorpaySubscriptions('rzp_test_fixture','fixture',fetcher)
 expect(await adapter.renewal(terms,payment.id)).toMatchObject({invoice:invoice.id,order:payment.order_id,payment:payment.id})
 const url=String(fetcher.mock.calls[1][0])
 expect(new URL(url).searchParams.get('subscription_id')).toBe(terms.external_subscription)
 expect(new URL(url).searchParams.get('payment_id')).toBe(payment.id)
 expect(fetcher.mock.calls.every(([,args])=>args?.redirect==='error')).toBe(true)
})

it('rejects mismatched invoices, periods, live credentials and incomplete webhook payloads',async()=>{
 const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(payment))
   .mockResolvedValueOnce(Response.json({items:[{...invoice,order_id:'order_mismatch'}]}))
 expect(()=>razorpaySubscriptions('unapproved-key','fixture',fetcher)).toThrow(/Test credentials/)
 await expect(razorpaySubscriptions('rzp_test_fixture','fixture',fetcher).renewal(terms,payment.id)).rejects.toThrow(/reconciliation/)
 expect(()=>subscriptionEnvelope({event:'subscription.charged',payload:{subscription:{entity:{id:'sub_fixture01'}}}})).toThrow(/Invalid/)
 expect(subscriptionEnvelope({event:'payment.captured'})).toBeNull()
})
