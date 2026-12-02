import { createHmac } from 'node:crypto'
import { describe,expect,it,vi } from 'vitest'
import { bind,checkoutSignature,envelope,razorpay,readBody,testMode,validSignature,verifyAndRecord,
  type Purchase,type Rpc } from '../../supabase/functions/_shared/razorpay'

const encoder=new TextEncoder()
const key='rzp_test_Fixture123'
const order='order_Example123'
const pay='pay_Example123'
const refund='rfnd_Example123'
const secret='local-fixture-secret'
const purchase:Purchase={id:'1',workspace_id:'2',receipt:'cfa_'+'1'.repeat(32),mode:'test',currency:'INR',amount_minor:5000,
  provider_order_id:order,state:'awaiting_payment'}
const row={id:order,receipt:purchase.receipt,amount:5000,currency:'INR'}
const payment={id:pay,order_id:order,amount:5000,currency:'INR',status:'captured',captured:true,amount_refunded:0}
const sign=(value:string)=>createHmac('sha256',secret).update(value).digest('hex')

describe('Razorpay test billing',()=>{
  it('validates the received byte sequence and uses the server-side order in the checkout signature',async()=>{
    const original='{"event":"payment.captured","payload":{}}'
    expect(await validSignature(secret,encoder.encode(original),sign(original))).toBe(true)
    expect(await validSignature(secret,encoder.encode(original+' '),sign(original))).toBe(false)
    expect(await validSignature(secret,encoder.encode(original),'bad')).toBe(false)
    expect(await checkoutSignature(secret,order,pay,sign(order+'|'+pay))).toBe(true)
    expect(await checkoutSignature(secret,'order_Other123',pay,sign(order+'|'+pay))).toBe(false)
    await expect(readBody(new Request('https://fixture.test',{method:'POST',body:'abcd'}),3)).rejects.toThrow('too large')
  })

  it('hard-disables live keys and prevents cross-mode API calls',async()=>{
    expect(testMode('live',key)).toBe(false)
    expect(testMode('test','rzp_live_Fixture123')).toBe(false)
    expect(()=>razorpay('rzp_live_Fixture123',secret)).toThrow('Test credentials')
    const fetcher=vi.fn<typeof fetch>()
    await expect(razorpay(key,secret,fetcher).create({...purchase,mode:'live'})).rejects.toThrow('Invalid checkout terms')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('creates an order from server terms at the fixed endpoint without redirects',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(row))
    const result=await razorpay(key,secret,fetcher).create(purchase)
    expect(result.amount).toBe(5000)
    const [url,request]=fetcher.mock.calls[0]
    expect(url).toBe('https://api.razorpay.com/v1/orders')
    expect(request).toMatchObject({method:'POST',redirect:'error'})
    expect(JSON.parse(String(request?.body))).toEqual({amount:5000,currency:'INR',receipt:purchase.receipt,partial_payment:false})
  })

  it('rejects provider association errors before granting and requires authoritative captured facts',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(row)).mockResolvedValueOnce(Response.json(payment))
    const record=vi.fn().mockResolvedValue('verified')
    expect(await verifyAndRecord(record as unknown as Rpc,razorpay(key,secret,fetcher),purchase,pay)).toBe('verified')
    expect(record).toHaveBeenCalledWith('cfa_billing_fulfill',{p_id:'1',p_order:order,p_payment:pay,
      p_amount:5000,p_currency:'INR',p_state:'captured'})
    fetcher.mockResolvedValueOnce(Response.json(row)).mockResolvedValueOnce(Response.json({...payment,status:'authorized',captured:false}))
    await verifyAndRecord(record as unknown as Rpc,razorpay(key,secret,fetcher),purchase,pay)
    expect(record).toHaveBeenLastCalledWith('cfa_billing_fulfill',expect.objectContaining({p_state:'authorized'}))
    expect(await bind(record as unknown as Rpc,purchase,{...row,currency:'USD'})).toBe(false)
    fetcher.mockResolvedValueOnce(Response.json({...row,receipt:'unrelated'})).mockResolvedValueOnce(Response.json(payment))
    await verifyAndRecord(record as unknown as Rpc,razorpay(key,secret,fetcher),purchase,pay)
    expect(record).toHaveBeenLastCalledWith('cfa_billing_hold',{p_id:'1',p_code:'association_mismatch'})
  })

  it('does not re-create an order during ambiguous order recovery',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({items:[row,row]}))
      .mockResolvedValueOnce(Response.json({items:[row]}))
    const adapter=razorpay(key,secret,fetcher)
    expect(await adapter.byReceipt(purchase.receipt)).toBeNull()
    expect(await adapter.byReceipt(purchase.receipt)).toEqual(row)
    expect(fetcher.mock.calls.every(([,request])=>request?.method==='GET')).toBe(true)
  })

  it('keeps only the signed event identifiers and ignores unsupported subscription events',()=>{
    expect(envelope({event:'subscription.charged'})).toBeNull()
    expect(envelope({event:'refund.processed',payload:{refund:{entity:{id:refund,payment_id:pay,amount:1500,notes:{private:'value'}}}}}))
      .toEqual({type:'refund.processed',order:null,payment:pay,refund})
    expect(()=>envelope({event:'payment.captured',payload:{payment:{entity:{id:'../../../other'}}}})).toThrow('Invalid event references')
  })

  it('never grants an already refunded payment discovered before fulfillment',async()=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(row))
      .mockResolvedValueOnce(Response.json({...payment,amount_refunded:2000}))
    const record=vi.fn().mockResolvedValue('reconciliation_required')
    await verifyAndRecord(record as unknown as Rpc,razorpay(key,secret,fetcher),purchase,pay)
    expect(record).toHaveBeenCalledWith('cfa_billing_fulfill',expect.objectContaining({p_state:'refunded'}))
  })
})
