export const orderPattern=/^order_[A-Za-z0-9]{5,40}$/
export const paymentPattern=/^pay_[A-Za-z0-9]{5,40}$/
export const refundPattern=/^rfnd_[A-Za-z0-9]{5,40}$/
export const uuidPattern=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export type Purchase={id:string;workspace_id:string;provider_order_id:string|null;receipt:string;amount_minor:number;currency:string;mode:string;state:string}
export type Rpc=<T>(name:string,args?:Record<string,unknown>)=>Promise<T>

const encoder=new TextEncoder()
const hex=(value:Uint8Array)=>Array.from(value,(byte)=>byte.toString(16).padStart(2,'0')).join('')
export const fingerprint=async(bytes:Uint8Array<ArrayBuffer>)=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
export function testMode(mode:string|undefined,key:string|undefined) {
  return mode==='test'&&typeof key==='string'&&/^rzp_test_[A-Za-z0-9]{5,40}$/.test(key)
}
export async function validSignature(secret:string,bytes:Uint8Array<ArrayBuffer>,signature:string|null) {
  if(!secret||!signature||!(/^[0-9a-f]{64}$/i.test(signature)))return false
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify'])
  return crypto.subtle.verify('HMAC',key,Uint8Array.from(signature.match(/../g)??[],(part)=>parseInt(part,16)),bytes)
}
export const checkoutSignature=(secret:string,order:string,payment:string,signature:string)=>
  validSignature(secret,encoder.encode(order+'|'+payment),signature)

export async function readBody(request:Request,limit=65536) {
  if(Number(request.headers.get('content-length'))>limit)throw new Error('Request too large')
  const stream=request.body?.getReader()
  if(!stream)throw new Error('Request body required')
  const chunks:Uint8Array[]=[]
  let total=0
  try {
    for(;;) {
      const part=await stream.read()
      if(part.done)break
      total+=part.value.byteLength
      if(total>limit){await stream.cancel();throw new Error('Request too large')}
      chunks.push(part.value)
    }
  } finally {stream.releaseLock()}
  const bytes=new Uint8Array(total)
  let position=0
  for(const chunk of chunks){bytes.set(chunk,position);position+=chunk.byteLength}
  return bytes
}

export function object(input:unknown):Record<string,unknown>|null {
  return input&&typeof input==='object'&&!Array.isArray(input)?input as Record<string,unknown>:null
}
const matches=(value:unknown,pattern:RegExp):value is string=>typeof value==='string'&&pattern.test(value)
const minor=(value:unknown):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=100000000

type ProviderOrder={id:string;receipt:string;amount:number;currency:string}
function providerOrder(value:unknown):ProviderOrder {
  const row=object(value)
  if(!row||!matches(row.id,orderPattern)||typeof row.receipt!=='string'||!minor(row.amount)||typeof row.currency!=='string')
    throw new Error('Invalid provider order')
  return {id:row.id,receipt:row.receipt,amount:row.amount,currency:row.currency}
}
type Payment={id:string;order:string;amount:number;currency:string;status:string;refunded:number}
function payment(value:unknown):Payment {
  const row=object(value)
  if(!row||!matches(row.id,paymentPattern)||!matches(row.order_id,orderPattern)||!minor(row.amount)||
    !minor(row.amount_refunded)||typeof row.currency!=='string'||typeof row.status!=='string'||
    (row.status==='captured'&&row.captured!==true))throw new Error('Invalid provider payment')
  return {id:row.id,order:row.order_id,amount:row.amount,currency:row.currency,status:row.status,refunded:row.amount_refunded}
}
const typeSet=new Set(['payment.captured','payment.failed','order.paid','refund.processed','payment.dispute.created'])
export function envelope(value:unknown) {
  const row=object(value)
  if(!row||typeof row.event!=='string')throw new Error('Invalid event')
  if(!typeSet.has(row.event))return null
  const payload=object(row.payload)
  const entity=(key:string)=>object(object(payload?.[key])?.entity)
  const pay=entity('payment')
  const refund=entity('refund')
  const dispute=entity('dispute')
  const rawOrder=entity('order')?.id??pay?.order_id
  const rawPayment=pay?.id??refund?.payment_id??dispute?.payment_id
  const rawRefund=refund?.id
  const order=matches(rawOrder,orderPattern)?rawOrder:null
  const payId=matches(rawPayment,paymentPattern)?rawPayment:null
  const refundId=matches(rawRefund,refundPattern)?rawRefund:null
  if((rawOrder!=null&&!order)||(rawPayment!=null&&!payId)||(rawRefund!=null&&!refundId)||
    (!order&&!payId)||(row.event==='refund.processed'&&(!payId||!refundId)))throw new Error('Invalid event references')
  return {type:row.event,order,payment:payId,refund:refundId}
}

export function razorpay(key:string,secret:string,fetcher=fetch) {
  if(!testMode('test',key)||!secret)throw new Error('Test credentials required')
  const authorization='Basic '+btoa(key+':'+secret)
  async function call(path:string,body?:Record<string,unknown>) {
    const response=await fetcher('https://api.razorpay.com/v1/'+path,{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:authorization,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,
    })
    if(!response.ok)throw new Error('Razorpay request could not be confirmed')
    return await response.json() as unknown
  }
  return {
    async create(purchase:Purchase) {
      if(purchase.mode!=='test'||purchase.currency!=='INR'||!minor(purchase.amount_minor)||purchase.amount_minor<100||
        !/^cfa_[a-f0-9]{32}$/.test(purchase.receipt))throw new Error('Invalid checkout terms')
      return providerOrder(await call('orders',{amount:purchase.amount_minor,currency:'INR',receipt:purchase.receipt,partial_payment:false}))
    },
    async byReceipt(receipt:string) {
      if(!/^cfa_[a-f0-9]{32}$/.test(receipt))throw new Error('Invalid receipt')
      const result=object(await call('orders?'+new URLSearchParams({receipt,count:'2'})))
      if(!Array.isArray(result?.items)||result.items.length!==1)return null
      const order=providerOrder(result.items[0])
      return order.receipt===receipt?order:null
    },
    async order(order:string) {
      if(!orderPattern.test(order))throw new Error('Invalid order reference')
      const row=providerOrder(await call('orders/'+order))
      if(row.id!==order)throw new Error('Order mismatch')
      return row
    },
    async payment(id:string) {
      if(!paymentPattern.test(id))throw new Error('Invalid payment reference')
      const row=payment(await call('payments/'+id))
      if(row.id!==id)throw new Error('Payment mismatch')
      return row
    },
    async payments(order:string) {
      if(!orderPattern.test(order))throw new Error('Invalid order reference')
      const result=object(await call('orders/'+order+'/payments'))
      if(!Array.isArray(result?.items)||result.items.length>100||result.count!==result.items.length)throw new Error('Invalid payment collection')
      const list=result.items.map(payment)
      if(list.some((entry)=>entry.order!==order))throw new Error('Payment association mismatch')
      return list
    },
    async refunds(id:string) {
      if(!paymentPattern.test(id))throw new Error('Invalid payment reference')
      const result=object(await call('payments/'+id+'/refunds?count=100'))
      if(!Array.isArray(result?.items)||result.items.length>=100||result.count!==result.items.length)
        throw new Error('Refund collection needs review')
      return result.items.map((value)=>{
        const row=object(value)
        if(!row||!matches(row.id,refundPattern)||row.payment_id!==id||!minor(row.amount)||row.amount<1||typeof row.status!=='string'||typeof row.currency!=='string')
          throw new Error('Invalid refund record')
        return {id:row.id,amount:row.amount,status:row.status,currency:row.currency}
      })
    },
  }
}
export type Provider=ReturnType<typeof razorpay>

export function sameOrder(local:Purchase,remote:ProviderOrder) {
  return local.mode==='test'&&local.receipt===remote.receipt&&local.amount_minor===remote.amount&&local.currency===remote.currency
    && (!local.provider_order_id||local.provider_order_id===remote.id)
}
export async function bind(rpc:Rpc,local:Purchase,remote:ProviderOrder) {
  if(!sameOrder(local,remote))return false
  return rpc<boolean>('cfa_billing_bind',{p_id:local.id,p_order:remote.id,p_receipt:remote.receipt,p_amount:remote.amount,p_currency:remote.currency})
}
export async function verifyAndRecord(rpc:Rpc,provider:Provider,local:Purchase,paymentId:string) {
  if(!local.provider_order_id)throw new Error('Provider order is unavailable')
  const order=await provider.order(local.provider_order_id)
  const value=await provider.payment(paymentId)
  if(!sameOrder(local,order)||value.order!==order.id) {
    await rpc('cfa_billing_hold',{p_id:local.id,p_code:'association_mismatch'})
    return 'reconciliation_required'
  }
  return rpc<string>('cfa_billing_fulfill',{p_id:local.id,p_order:order.id,p_payment:value.id,
    p_amount:value.amount,p_currency:value.currency,p_state:value.refunded>0&&local.state!=='verified'&&
    !['partial_refund','refund_review','refunded'].includes(local.state)?'refunded':value.status})
}
