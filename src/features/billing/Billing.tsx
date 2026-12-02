import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {FunctionsHttpError,type SupabaseClient} from '@supabase/supabase-js'
import {checkoutScript,type CheckoutResult} from './checkout'

type Balance={available:number;reserved:number}
type Product={id:string;name:string;description:string;kind:'pack'|'plan';cycle:string;version:number;
  amount_minor:number;tax_minor:number|null;currency:string;credits:number;entitlements:Record<string,unknown>}
type Order={id:string;catalog_id:string;created_at:string;verified_at:string|null;provider_payment_id:string|null;
  provider_order_id:string|null;mode:string;amount_minor:number;credits:number;currency:string;state:string;issue:string|null;
  receipt:string;refunded_minor:number;snapshot:{product:string;version:number;taxMinor:number;merchantName:string;merchantAddress:string}}
type Ledger={id:string;created_at:string;event_type:string;available_delta:number;reserved_delta:number;credit_source:string|null;
  project:string|null;provider:string|null;provider_model:string|null;job_type:string|null}
type Rate={id:string;provider:string;model_key:string;capability:string;rate:number;unit:string;valid_until:string|null}
type Overview={balance:Balance;configured:boolean;subscription:{state:string;policy:string};catalog:Product[];orders:Order[];
  ledger:Ledger[];totals:{purchased:number;granted:number;consumed:number;released:number;refunds:number};rates:Rate[]}
const catalogTerms:Record<string,string>={
  maxWorkspaces:'Workspaces',maxBrands:'Brands',maxTeamMembers:'Team members',storageMegabytes:'Storage (MB)',
  maxConcurrentJobs:'Concurrent jobs',supportLevel:'Support level',
}
const sections=['Overview','Plans and pricing','Credit wallet','Usage','Payments','Subscription'] as const
const number=(value:number)=>new Intl.NumberFormat(undefined,{maximumFractionDigits:6}).format(value)
const money=(paise:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(paise/100)
const date=(value:string)=>new Date(value).toLocaleString()
const display=(value:string)=>value.replaceAll('_',' ')
const issues:Record<string,string>={
  creation_uncertain:'Order creation could not be confirmed. An operator must reconcile the original reference.',
  amount_or_currency:'Provider amount or currency differs from the accepted purchase.',
  association_mismatch:'Provider references need operator review.',
  dispute:'A payment dispute requires operator review.',
  credits_unavailable:'The refund was verified. Reserved credits are protected and the adjustment needs review.',
}
const receiptAvailable=(order:Order)=>Boolean(Number.isInteger(order.snapshot.taxMinor)&&order.verified_at&&order.provider_payment_id&&order.snapshot.merchantName&&order.snapshot.merchantAddress)
const receiptLines=(order:Order)=>[
  'CreatorFlowAI test-mode payment receipt',order.snapshot.merchantName,order.snapshot.merchantAddress,'Receipt reference '+order.receipt,
  'Verified on '+date(order.verified_at??order.created_at),order.snapshot.product+' · Version '+order.snapshot.version,
  'Gross amount '+money(order.amount_minor)+' INR','Included tax '+money(order.snapshot.taxMinor)+' INR',
  'Provider payment '+order.provider_payment_id,'Current status '+display(order.state),
  'Verified refunds '+money(order.refunded_minor??0)+' INR','Test payment receipt. No statutory tax invoice was issued.',
]
function downloadReceipt(order:Order) {
  const url=URL.createObjectURL(new Blob([receiptLines(order).join('\n')],{type:'text/plain;charset=utf-8'}))
  const link=document.createElement('a')
  link.href=url;link.download=order.receipt+'.txt';link.click()
  window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export function WalletSummary({client,workspace}:{client:SupabaseClient;workspace:string}) {
  const [balance,setBalance]=useState<Balance|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_wallet_balance',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
      if(!abort.signal.aborted&&!error&&data)setBalance(data as Balance)
    })
    return ()=>abort.abort()
  },[client,workspace])
  return <section className="studio-panel grid gap-2">
    <div className="flex flex-wrap justify-between gap-2"><h2>Workspace credits</h2><Link className="studio-link" to="/billing">Open billing</Link></div>
    <p className="text-sm text-muted">{balance?number(balance.available)+' available · '+number(balance.reserved)+' reserved':'Wallet balance unavailable'}</p>
  </section>
}

function Usage({ledger,rates,balance}:{ledger:Ledger[];rates:Rate[];balance:Balance}) {
  const [rateId,setRateId]=useState('')
  const [units,setUnits]=useState(1)
  const [group,setGroup]=useState<'project'|'provider'|'provider_model'|'job_type'>('project')
  const rate=rates.find((row)=>row.id===rateId)
  const sum=rate&&Number.isFinite(units)&&units>0?Math.round(rate.rate*units*1e6)/1e6:null
  const groups=new Map<string,number>()
  for(const row of ledger.filter((row)=>row.event_type==='settle')) {
    const key=row[group]??'Unclassified'
    groups.set(key,(groups.get(key)??0)-row.available_delta-row.reserved_delta)
  }
  return <div className="grid gap-4 lg:grid-cols-2">
    <section className="studio-panel grid content-start gap-3">
      <h2>Recorded production consumption</h2>
      <label>Group by<select value={group} onChange={(event)=>setGroup(event.target.value as typeof group)}>
        <option value="project">Project</option><option value="provider">Provider</option>
        <option value="provider_model">Model</option><option value="job_type">Capability</option></select></label>
      {!groups.size&&<p>No settled consumption in the recent ledger.</p>}
      <dl className="grid gap-2">{[...groups].sort((a,b)=>b[1]-a[1]).map(([key,value])=><div key={key} className="flex flex-wrap justify-between gap-2">
        <dt>{display(key)}</dt><dd>{number(value)} credits</dd></div>)}</dl>
      <p className="text-xs text-muted">Grouping uses the latest 200 ledger transactions and existing job reservations.</p>
    </section>
    <section className="studio-panel grid content-start gap-3">
      <h2>Production cost estimator</h2>
      <label>Verified rate<select value={rateId} onChange={(event)=>setRateId(event.target.value)}>
        <option value="">Choose a provider model</option>
        {rates.map((row)=><option key={row.id} value={row.id}>{row.provider} · {row.model_key} · {row.unit}</option>)}</select></label>
      {!rates.length&&<p>No current verified pricing rates.</p>}
      <label>Quantity<input type="number" min="1" max="10000" step="1" value={Number.isNaN(units)?'':units}
        onChange={(event)=>setUnits(event.target.valueAsNumber)} /></label>
      {rate&&sum!==null&&<dl className="grid gap-1 text-sm">
        <dt>Rate</dt><dd>{number(rate.rate)} credits per {rate.unit}</dd><dt>Estimated credits</dt><dd>{number(sum)}</dd>
        <dt>Additional credits needed</dt><dd>{number(Math.max(0,sum-balance.available))}</dd>
        <dt>Catalog validity</dt><dd>{rate.valid_until?date(rate.valid_until):'Revalidated at submission'}</dd>
      </dl>}
      <p className="text-sm text-muted">The selected studio verifies the final offer and requires explicit authorization. This estimate does not reserve credits.</p>
    </section>
  </div>
}

export function Billing({client,workspace,workspaceName}:{client:SupabaseClient;workspace:string;workspaceName?:string}) {
  const [section,setSection]=useState<typeof sections[number]>('Overview')
  const [data,setData]=useState<Overview|null>(null)
  const [revision,setRevision]=useState(0)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [selected,setSelected]=useState('')
  const [reviewed,setReviewed]=useState(false)
  const [busy,setBusy]=useState(false)
  const [cycle,setCycle]=useState<'monthly'|'annual'>('monthly')
  const [type,setType]=useState('')
  const [start,setStart]=useState('')
  const [document,setDocument]=useState('')
  const pending=useRef<{catalog:string;id:string}|null>(null)
  const product=data?.catalog.find((row)=>row.kind==='pack'&&row.id===selected)
  const receipt=data?.orders.find((row)=>row.id===document)
  const packs=data?.catalog.filter((row)=>row.kind==='pack')??[]
  const plans=data?.catalog.filter((row)=>row.kind==='plan'&&row.cycle===cycle)??[]
  const dailyUsage=new Map<string,number>()
  for(const row of data?.ledger??[]) {
    if(row.event_type!=='settle')continue
    const day=row.created_at.slice(0,10)
    dailyUsage.set(day,(dailyUsage.get(day)??0)-row.available_delta-row.reserved_delta)
  }
  const recentUsage=[...dailyUsage].slice(0,14).reverse()
  const usageScale=Math.max(1,...recentUsage.map((entry)=>entry[1]))
  const transactions=data?.ledger.filter((row)=>(!type||row.event_type===type)&&(!start||row.created_at.slice(0,10)>=start))??[]

  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_billing_overview',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error||!data){setData(null);setError(error?.code==='42501'?'Workspace owner or billing access is required.':'Billing workspace unavailable. Check the Phase 6A migration.')}
      else setData(data as Overview)
    },()=>{if(!abort.signal.aborted)setError('Billing could not load. Refresh and try again.')})
    return ()=>abort.abort()
  },[client,workspace,revision])

  function refresh() {setRevision((value)=>value+1)}
  function select(id:string) {setSelected(id);setReviewed(false);setSection('Plans and pricing')}
  async function verify(id:string,result:CheckoutResult) {
    try {
      const response=await client.functions.invoke<{state:string}>('billing-checkout',{body:{action:'verify',
        workspace,purchase:id,payment:result.razorpay_payment_id,signature:result.razorpay_signature},signal:AbortSignal.timeout(25000)})
      if(response.error||!response.data?.state)throw new Error()
      if(response.data.state==='verified'){pending.current=null;setReviewed(false)}
      setMessage(response.data.state==='verified'?'Razorpay test payment verified. Credits were recorded in the workspace wallet.':
        'Payment state · '+display(response.data.state)+'. Check Payments for the authoritative record.')
    } catch {setMessage('Payment confirmation is pending. Check Payments before trying again.')}
    finally {setBusy(false);refresh()}
  }
  async function pay(catalog:string,id?:string) {
    if(!id&&!reviewed)return
    if(!id&&pending.current?.catalog!==catalog)pending.current={catalog,id:crypto.randomUUID()}
    const purchase=id??pending.current?.id
    if(!purchase)return
    setBusy(true);setError('');setMessage('')
    try {
      const {data,error}=await client.functions.invoke<{order:string;key:string;amount:number;currency:'INR'}>('billing-checkout',{
        body:{action:'create',workspace,catalog,purchase},signal:AbortSignal.timeout(25000),
      })
      if(error)throw error
      if(!data||!/^rzp_test_[A-Za-z0-9]{5,40}$/.test(data.key)||!/^order_[A-Za-z0-9]{5,40}$/.test(data.order)
        ||data.currency!=='INR'||!Number.isSafeInteger(data.amount)||data.amount<100)throw new Error()
      const Checkout=await checkoutScript()
      const instance=new Checkout({key:data.key,order_id:data.order,amount:data.amount,currency:data.currency,name:'CreatorFlowAI',
        description:'Test credit pack checkout',handler:(result)=>{
          if(result.razorpay_order_id!==data.order){setError('Checkout association could not be confirmed.');setBusy(false);refresh();return}
          void verify(purchase,result)
        },modal:{ondismiss:()=>{setBusy(false);refresh()}}})
      instance.on('payment.failed',()=>{setMessage('The provider reported an unsuccessful attempt. Check Payments for verified status.');refresh()})
      instance.open()
    } catch(failure) {
      let message='Checkout could not open. Check Payments before retrying the same order.'
      if(failure instanceof FunctionsHttpError) {
        try {const payload=await failure.context.json();if(typeof payload?.error==='string')message=payload.error}
        catch { /* Preserve the safe fallback. */ }
      }
      setError(message);setBusy(false);refresh()
    }
  }

  return <div className="grid min-w-0 gap-5 print:text-black">
    <header className="flex flex-wrap items-end justify-between gap-3 print:hidden">
      <div><p className="text-sm text-muted">{workspaceName??'Workspace'}</p><h1>Billing and credits</h1></div>
      <button className="studio-secondary" disabled={busy} onClick={()=>{setError('');refresh()}}>Refresh billing</button>
    </header>
    {error&&<p role="alert" className="studio-panel print:hidden">{error}</p>}
    {message&&<p role="status" className="studio-panel print:hidden">{message}</p>}
    {!data&&!error&&<p role="status">Loading billing records…</p>}
    {data&&<div className="grid gap-5 print:hidden">
      <nav aria-label="Billing views" className="flex flex-wrap gap-2">{sections.map((tab)=><button key={tab} aria-pressed={section===tab}
        className={section===tab?'studio-primary':'studio-secondary'} onClick={()=>setSection(tab)}>{tab}</button>)}</nav>
      {section==='Overview'&&<>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['Current plan','Existing workspace access'],['Subscription','No recurring subscription'],
            ['Available credits',number(data.balance.available)],['Reserved credits',number(data.balance.reserved)],
          ].map(([label,value])=><div className="studio-panel" key={label}><dt className="text-sm text-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
        </dl>
        <section className="studio-panel grid gap-3">
          <h2>Billing activity</h2>
          <p>{data.configured?'Razorpay test catalog configured. Checkout checks server readiness.':'Test checkout configuration required.'}</p>
          <p>Latest payment · {data.orders[0]?display(data.orders[0].state):'No payments'}</p>
          <p>Latest credit transaction · {data.ledger[0]?display(data.ledger[0].event_type)+' on '+date(data.ledger[0].created_at):'No transactions'}</p>
          <div className="flex flex-wrap gap-2">
            <button className="studio-primary" onClick={()=>setSection('Plans and pricing')}>Purchase credits</button>
            <button className="studio-secondary" onClick={()=>setSection('Subscription')}>Manage subscription</button>
          </div>
        </section>
      </>}
      {section==='Plans and pricing'&&<div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid gap-4">
          <section className="studio-panel grid gap-3"><h2>Subscription plans</h2>
            <label>Billing cycle<select value={cycle} onChange={(event)=>setCycle(event.target.value as typeof cycle)}>
              <option value="monthly">Monthly</option><option value="annual">Annual</option></select></label>
            <p className="text-sm text-muted">Recurring checkout is unavailable pending merchant eligibility and staging verification.</p>
            {!plans.length&&<p>No configured plan versions for this cycle.</p>}
            <ul className="grid gap-3 sm:grid-cols-2">{plans.map((plan)=><li className="rounded-card bg-raised p-4" key={plan.id}>
              <h3>{plan.name}</h3><p>{plan.description}</p><p>{money(plan.amount_minor)} · {number(plan.credits)} included credits</p>
              {Object.entries(plan.entitlements).flatMap(([key,value])=>catalogTerms[key]&&(typeof value==='number'||typeof value==='string')?
                [<p className="text-sm" key={key}>{catalogTerms[key]} · {value}</p>]:[])}
              <p className="text-sm text-muted">Catalog revision {plan.version} · Purchase unavailable</p>
            </li>)}</ul>
          </section>
          <section className="studio-panel grid gap-3"><h2>Credit packs</h2>
            {!packs.length&&<p>No verified test credit packs are configured.</p>}
            <ul className="grid gap-3 sm:grid-cols-2">{packs.map((row)=><li key={row.id} className="grid gap-2 rounded-card bg-raised p-4">
              <h3>{row.name}</h3><p>{row.description}</p><p>{number(row.credits)} credits · {money(row.amount_minor)}</p>
              <button className="studio-secondary w-fit" disabled={busy} onClick={()=>select(row.id)}>Review purchase</button>
            </li>)}</ul>
          </section>
        </div>
        <aside className="studio-panel grid gap-3"><h2>Checkout review</h2>
          {!product?<p>Select a configured credit pack.</p>:<>
            <h3>{product.name}</h3>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt>Quantity</dt><dd>1 pack</dd><dt>Credit grant</dt><dd>{number(product.credits)}</dd>
              <dt>Subtotal</dt><dd>{money(product.amount_minor-(product.tax_minor??0))}</dd>
              <dt>Included tax</dt><dd>{product.tax_minor===null?'Unavailable':money(product.tax_minor)}</dd><dt>Total (INR)</dt><dd>{money(product.amount_minor)}</dd>
              <dt>Revision</dt><dd>{product.version}</dd>
            </dl>
            <label className="studio-option"><input type="checkbox" checked={reviewed} onChange={(event)=>setReviewed(event.target.checked)} />
              Confirm this exact pack and test amount</label>
            <button className="studio-primary" disabled={busy||!reviewed||!data.configured||product.tax_minor===null} onClick={()=>void pay(product.id)}>Open Razorpay test checkout</button>
          </>}
        </aside>
      </div>}
      {section==='Credit wallet'&&<section className="studio-panel grid gap-4">
        <h2>Credit wallet</h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {[['Available',data.balance.available],['Reserved',data.balance.reserved],...Object.entries(data.totals)].map(([label,value])=><div key={label}>
            <dt className="capitalize text-sm text-muted">{label}</dt><dd>{number(Number(value))}</dd></div>)}
        </dl>
        <div className="flex flex-wrap items-end gap-3">
          <label>Transaction type<select value={type} onChange={(event)=>setType(event.target.value)}>
            <option value="">All types</option>{['grant','purchase','reserve','settle','release','adjust','refund'].map((value)=><option key={value}>{value}</option>)}
          </select></label>
          <label>From date<input type="date" value={start} onChange={(event)=>setStart(event.target.value)} /></label>
          <button className="studio-secondary" onClick={()=>setSection('Plans and pricing')}>Purchase credits</button>
        </div>
        {recentUsage.length>0&&<figure className="grid gap-2 rounded-card bg-raised p-3">
          <figcaption className="font-semibold">Settled usage by day</figcaption>
          <div className="flex h-16 items-end gap-1" aria-hidden="true">{recentUsage.map(([day,value])=><div key={day}
            className="flex-1 rounded-t bg-accent" title={day+' · '+number(value)+' credits'}
            style={{height:Math.max(2,value/usageScale*100)+'%'}} />)}</div>
          <details><summary className="cursor-pointer text-sm">Daily usage values</summary><dl className="grid grid-cols-2 gap-1 text-sm">
            {recentUsage.map(([day,value])=><div className="contents" key={day}><dt>{day}</dt><dd>{number(value)} credits</dd></div>)}</dl></details>
        </figure>}
        <ul className="divide-y divide-line">{transactions.map((row)=><li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={row.id}>
          <span className="capitalize">{row.event_type} · {date(row.created_at)}{row.credit_source?' · '+row.credit_source:''}</span>
          <span>{number(row.available_delta)} available · {number(row.reserved_delta)} reserved</span>
        </li>)}</ul>
        {!transactions.length&&<p>No matching ledger transactions.</p>}
        <p className="text-xs text-muted">The transaction view includes up to 200 recent entries. Balance and totals use the entire ledger.</p>
      </section>}
      {section==='Usage'&&<Usage ledger={data.ledger} rates={data.rates} balance={data.balance} />}
      {section==='Payments'&&<section className="studio-panel grid gap-3"><h2>Payment history</h2>
        {!data.orders.length&&<p>No payment records.</p>}
        <ul className="grid gap-3">{data.orders.map((order)=><li key={order.id} className="grid gap-2 rounded-card bg-raised p-4">
          <div className="flex flex-wrap justify-between gap-2"><h3>{order.snapshot.product}</h3><strong>{money(order.amount_minor)}</strong></div>
          <p className="capitalize">{display(order.state)} · Razorpay test mode</p>
          <p className="break-all text-sm text-muted">{date(order.created_at)} · {order.receipt}</p>
          {order.refunded_minor>0&&<p className="text-sm">Verified provider refunds · {money(order.refunded_minor)}</p>}
          {order.provider_payment_id&&<p className="break-all text-sm">Payment reference {order.provider_payment_id}</p>}
          {order.issue&&<p role="status">{issues[order.issue]??'This payment needs reconciliation.'}</p>}
          <div className="flex flex-wrap gap-2">
            {receiptAvailable(order)&&<button className="studio-secondary" onClick={()=>setDocument(order.id)}>View receipt</button>}
            {['awaiting_payment','payment_failed'].includes(order.state)&&<button className="studio-secondary" disabled={busy}
              onClick={()=>{if(window.confirm('Resume the original test order for '+money(order.amount_minor)+'?'))void pay(order.catalog_id,order.id)}}>Resume original order</button>}
          </div>
        </li>)}</ul>
      </section>}
      {section==='Subscription'&&<section className="studio-panel grid gap-3"><h2>Subscription management</h2>
        <p>This workspace uses existing access. There is no verified recurring subscription, renewal, or cancellation record.</p>
        <p>Recurring activation and plan changes require verified merchant eligibility, approved terms and a separate rollout.</p>
        <button className="studio-secondary w-fit" onClick={()=>setSection('Plans and pricing')}>View plan catalog</button>
      </section>}
    </div>}
    {receipt&&receiptAvailable(receipt)&&<section className="studio-panel grid gap-2">
      <h2>Verified test payment receipt</h2>
      {receiptLines(receipt).map((line,index)=><p className="break-words whitespace-pre-line text-sm" key={index}>{line}</p>)}
      <div className="flex gap-2 print:hidden">
        <button className="studio-secondary" onClick={()=>downloadReceipt(receipt)}>Download receipt</button>
        <button className="studio-secondary" onClick={()=>window.print()}>Print receipt</button>
        <button className="studio-secondary" onClick={()=>setDocument('')}>Close receipt</button>
      </div>
    </section>}
  </div>
}
