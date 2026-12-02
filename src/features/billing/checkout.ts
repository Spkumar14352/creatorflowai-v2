export type CheckoutResult={razorpay_payment_id:string;razorpay_order_id:string;razorpay_signature:string}
type Options={key:string;order_id:string;amount:number;currency:'INR';name:string;description:string;
  handler:(result:CheckoutResult)=>void;modal:{ondismiss:()=>void}}
type Checkout=new(options:Options)=>{open:()=>void;on:(event:string,callback:()=>void)=>void}
let loading:Promise<Checkout>|null=null

export function checkoutScript() {
  const target=window as Window&{Razorpay?:Checkout}
  if(target.Razorpay)return Promise.resolve(target.Razorpay)
  if(loading)return loading
  loading=new Promise<Checkout>((resolve,reject)=>{
    const script=document.createElement('script')
    const fail=()=>{
      window.clearTimeout(timer)
      script.remove()
      reject(new Error('Secure checkout could not load'))
    }
    const timer=window.setTimeout(fail,15000)
    script.src='https://checkout.razorpay.com/v1/checkout.js'
    script.async=true
    script.onload=()=>{
      if(!target.Razorpay){fail();return}
      window.clearTimeout(timer)
      resolve(target.Razorpay)
    }
    script.onerror=fail
    document.head.append(script)
  }).catch((failure:unknown)=>{loading=null;throw failure})
  return loading
}
