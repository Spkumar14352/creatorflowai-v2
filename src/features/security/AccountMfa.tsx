import {useEffect,useState,type FormEvent} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'

type Factor={id:string;friendly_name?:string;status:string}
type Pending={id:string;qr:string}
export function AccountMfa({client}:{client:SupabaseClient}) {
  const [factors,setFactors]=useState<Factor[]|null>(null)
  const [level,setLevel]=useState<string|null>(null)
  const [pending,setPending]=useState<Pending|null>(null)
  const [intent,setIntent]=useState<{id:string;operation:'verify'|'remove'}|null>(null)
  const [refresh,setRefresh]=useState(0)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    void Promise.all([client.auth.mfa.listFactors(),client.auth.mfa.getAuthenticatorAssuranceLevel()]).then(([list,assurance])=>{
      if(!active)return
      if(!list.error)setFactors(list.data.all.filter((row)=>row.factor_type==='totp'))
      if(!assurance.error)setLevel(assurance.data.currentLevel)
    },()=>{})
    return ()=>{active=false}
  },[client,refresh])

  async function operation(work:()=>Promise<void>) {
    setBusy(true);setError('');setStatus('')
    try {await work();setRefresh((n)=>n+1)}
    catch {setError('The authentication operation could not be confirmed. Check the code and current session, then retry.')}
    finally {setBusy(false)}
  }
  async function enroll() {
    await operation(async()=>{
      const {data,error}=await client.auth.mfa.enroll({factorType:'totp'})
      if(error||data.type!=='totp'||!data.totp.qr_code.startsWith('data:image/svg+xml;utf8,'))throw new Error()
      setPending({id:data.id,qr:data.totp.qr_code})
      setIntent({id:data.id,operation:'verify'})
    })
  }
  async function verify(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const code=String(new FormData(form).get('code')??'')
    form.reset()
    if(!intent||!/^[0-9]{6}$/.test(code))return
    await operation(async()=>{
      const result=await client.auth.mfa.challengeAndVerify({factorId:intent.id,code})
      if(result.error)throw result.error
      if(intent.operation==='remove') {
        const result=await client.auth.mfa.unenroll({factorId:intent.id})
        if(result.error)throw result.error
        setStatus('Authenticator removed. Review remaining factors before signing out.')
      } else setStatus('Verification recorded by Supabase Auth.')
      setIntent(null);setPending(null)
    })
  }
  return <section className="grid gap-3 rounded-card border border-line p-4">
    <h3>Authenticator app</h3>
    <p className="text-sm text-muted">Current assurance · {level??'Unavailable'}. Recovery codes are unavailable. Contact the authorized operator if you lose access to all factors.</p>
    {error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
    {factors?.map((factor)=><div className="flex flex-wrap items-center gap-2" key={factor.id}>
      <span>{factor.friendly_name??'TOTP factor'} · {factor.status}</span>
      {factor.status==='verified'?<>
        <button className="studio-secondary" disabled={busy||Boolean(pending)} onClick={()=>setIntent({id:factor.id,operation:'verify'})}>Challenge factor</button>
        <button className="studio-secondary" disabled={busy||Boolean(pending)} onClick={()=>{
          if(window.confirm('Remove this authenticator after a successful challenge?'))setIntent({id:factor.id,operation:'remove'})
        }}>Remove after verification</button>
      </>:<button className="studio-secondary" disabled={busy} onClick={()=>void operation(async()=>{
        const {error}=await client.auth.mfa.unenroll({factorId:factor.id})
        if(error)throw error
        setPending(null);setIntent(null)
      })}>Cancel incomplete enrollment</button>}
    </div>)}
    <button className="studio-secondary w-fit" disabled={busy||Boolean(pending)} onClick={()=>void enroll()}>Enroll authenticator</button>
    {pending&&<div className="grid gap-2"><p>Scan this private code with your authenticator app. Keep it out of screenshots and shared documents.</p>
      <img src={pending.qr} className="size-44 bg-white p-2" alt="Authenticator enrollment QR code" /></div>}
    {intent&&<form className="flex flex-wrap items-end gap-2" onSubmit={(event)=>void verify(event)} key={intent.id+intent.operation}>
      <label>Six-digit authenticator code<input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" /></label>
      <button className="studio-primary" disabled={busy}>{intent.operation==='remove'?'Verify and remove':'Verify authenticator'}</button>
    </form>}
  </section>
}
