import {useEffect,useRef,useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'

type Plan={id:string;name:string;version:number;cycle:string;amount:number;credits:number;cycles:number}
type State={id:string;plan:string;version:number;cycle:string;state:string;periodStart:string|null;
 periodEnd:string|null;renewal:string|null;verified:string|null;confirmedCycles:number;authorization:string|null}
type Snapshot={plans:Plan[];subscription:State|null;extendedYouTube:boolean}
const format=(value:string|null)=>value?new Date(value).toLocaleDateString():'Unconfirmed'
const money=(amount:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(amount/100)

export function Subscriptions({client,workspace}:{client:SupabaseClient;workspace:string}) {
 const [data,setData]=useState<Snapshot|null>(null)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [selected,select]=useState('')
 const [reviewed,review]=useState(false)
 const [busy,setBusy]=useState(false)
 const [version,refresh]=useState(0)
 const request=useRef<{plan:string;id:string}|null>(null)
 useEffect(()=>{
   const abort=new AbortController()
   void client.rpc('cfa_test_subscription_overview',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
     if(abort.signal.aborted)return
     if(error||!data)setError('Test subscription records are unavailable.')
     else setData(data)
   })
   return ()=>abort.abort()
 },[client,workspace,version])
 const plan=data?.plans.find((item)=>item.id===selected)
 const state=data?.subscription
 const authorization=state?.state==='created'&&state.authorization&&/^https:\/\/rzp\.io\/[A-Za-z0-9/_-]{1,100}$/.test(state.authorization)
   ?state.authorization:null
 async function submit() {
   if(!plan||!reviewed||busy)return
   if(request.current?.plan!==plan.id)request.current={plan:plan.id,id:crypto.randomUUID()}
   setBusy(true);setNotice('');setError('')
   const result=await client.rpc('cfa_test_subscription_request',{p_workspace:workspace,p_catalog:plan.id,p_id:request.current.id})
   setBusy(false)
   if(result.error){setError('Request could not be confirmed. Refresh and check the original subscription.');return}
   review(false);setNotice('Test request recorded. The staged billing worker must prepare authorization.')
   refresh((value)=>value+1)
 }
 return <section className="studio-panel grid gap-3">
   <div className="flex flex-wrap items-center justify-between gap-2"><h2>Test subscriptions</h2>
     <button className="studio-secondary" onClick={()=>{setError('');refresh((value)=>value+1)}}>Refresh subscription</button>
   </div>
   <p className="text-sm text-muted">Razorpay test mode. Only independently verified renewals add test credits. Live subscriptions are unavailable.</p>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {state?<dl className="grid gap-1 text-sm">
     <dt>Plan</dt><dd>{state.plan} · {state.cycle} · Revision {state.version}</dd>
     <dt>Provider state</dt><dd className="capitalize">{state.state.replaceAll('_',' ')}</dd>
     <dt>Current period</dt><dd>{format(state.periodStart)} to {format(state.periodEnd)}</dd>
     <dt>Next renewal</dt><dd>{format(state.renewal)}</dd>
     <dt>Verified paid cycles</dt><dd>{state.confirmedCycles}</dd>
     <dt>Last verified</dt><dd>{format(state.verified)}</dd>
     <dt>Extended private YouTube test upload</dt><dd>{data?.extendedYouTube?'Entitled':'Unavailable'}</dd>
   </dl>:data&&<p>No test subscription recorded.</p>}
   {state?.state==='requested'&&<p className="text-sm break-all">Worker request ID {state.id}</p>}
   {state?.state==='reconciliation_required'&&<p className="text-sm">An operator must reconcile the original request before retrying.</p>}
   {authorization&&<a className="studio-link w-fit" href={authorization} target="_blank" rel="noopener noreferrer">Open Razorpay test authorization</a>}
   {data&&(!state||['cancelled','completed','expired'].includes(state.state))&&Boolean(data.plans.length)&&<div className="grid gap-3">
     <label>Configured test plan<select value={selected} onChange={(event)=>{select(event.target.value);review(false)}}>
       <option value="">Choose a test plan</option>
       {data.plans.map((item)=><option key={item.id} value={item.id}>{item.name} · {item.cycle} · {money(item.amount)}</option>)}
     </select></label>
     {plan&&<label className="studio-option"><input type="checkbox" checked={reviewed} onChange={(event)=>review(event.target.checked)} />
       I authorize this {plan.cycles}-cycle test request for {money(plan.amount)} per cycle and {plan.credits} test credits per verified payment.
     </label>}
     <button className="studio-primary w-fit" disabled={!plan||!reviewed||busy} onClick={()=>void submit()}>Request test subscription</button>
   </div>}
 </section>
}
