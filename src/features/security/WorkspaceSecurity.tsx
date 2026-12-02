import {useEffect,useState,type FormEvent} from 'react'
import {Link,useNavigate} from 'react-router-dom'
import type {SupabaseClient} from '@supabase/supabase-js'

const roles=['manager','creator','reviewer','publisher','viewer','billing']
const brandRoles=roles.filter((role)=>role!=='billing')
const caps=['per_generation','per_project','daily','monthly'] as const
type Limit=typeof caps[number]
type Invite={id:string;email:string;workspace_role:string;expires_at:string;consumed_at:string|null;revoked_at:string|null}
type Limits={revision:number}&Record<Limit,number|null>
export const validInvitationToken=(value:string)=>/^[a-f0-9]{64}$/.test(value)

function freshToken() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte)=>byte.toString(16).padStart(2,'0')).join('')
}
export function Invitations({client,workspace,brands}:{client:SupabaseClient;workspace:string;brands:{id:string;name:string}[]}) {
  const [items,setItems]=useState<Invite[]|null>(null)
  const [refresh,update]=useState(0)
  const [link,setLink]=useState('')
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_invitation_list',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error)setError('Invitations could not be loaded.')
      else setItems(data as Invite[])
    })
    return ()=>abort.abort()
  },[client,workspace,refresh])
  async function act(action:'create'|'rotate'|'revoke',id:string,form?:FormData) {
    setBusy(true);setError('');setNotice('');setLink('')
    const token=action==='revoke'?null:freshToken()
    try {
      const brand=form?.get('brand')||null
      const tokenHash=token?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),
        (byte)=>byte.toString(16).padStart(2,'0')).join(''):null
      const {error}=await client.rpc('cfa_invitation_manage',{p_workspace:workspace,p_id:id,p_action:action,p_token_hash:tokenHash,
        p_email:form?.get('email')??null,p_role:form?.get('role')??null,p_brand:brand,p_brand_role:brand?form?.get('brandRole'):null})
      if(error)throw error
      if(token)setLink(window.location.origin+'/invite#'+token)
      setNotice(token?'Invitation ready. Share it privately with the intended recipient.':'Invitation revoked.')
      update((n)=>n+1)
    } catch {setError('Invitation change unavailable. Verify the workspace, role, recipient and rate limit.')}
    finally {setBusy(false)}
  }
  return <section className="grid gap-3 rounded-card border border-line p-4">
    <h3>Team invitations</h3><p className="text-sm text-muted">Single-use links expire in 48 hours and require the invited verified email. Delivery is manual.</p>
    <form className="grid gap-2 sm:grid-cols-2" onSubmit={(event)=>{
      event.preventDefault();void act('create',crypto.randomUUID(),new FormData(event.currentTarget))
    }}>
      <label>Invited email<input name="email" type="email" maxLength={254} required /></label>
      <label>Workspace role<select name="role" defaultValue="viewer">{roles.map((role)=><option key={role}>{role}</option>)}</select></label>
      <label>Brand access<select name="brand"><option value="">No brand assignment</option>{brands.map((brand)=><option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></label>
      <label>Brand role<select name="brandRole" defaultValue="viewer">{brandRoles.map((role)=><option key={role}>{role}</option>)}</select></label>
      <button className="studio-primary w-fit" disabled={busy}>Create invitation link</button>
    </form>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {link&&<label>Private share link<input readOnly value={link} onFocus={(event)=>event.currentTarget.select()} /></label>}
    {items?.map((item)=><div className="flex flex-wrap items-center gap-2 border-t border-line py-2" key={item.id}>
      <span className="break-all text-sm">{item.email} · {item.workspace_role} · {item.consumed_at?'Accepted':item.revoked_at?'Revoked':'Expires '+new Date(item.expires_at).toLocaleString()}</span>
      {!item.consumed_at&&!item.revoked_at&&<>
        <button className="studio-secondary" disabled={busy} onClick={()=>void act('rotate',item.id)}>Replace link</button>
        <button className="studio-secondary" disabled={busy} onClick={()=>{
          if(window.confirm('Revoke this invitation?'))void act('revoke',item.id)
        }}>Revoke</button>
      </>}
    </div>)}
  </section>
}

export function AcceptInvitation({client}:{client:SupabaseClient}) {
  const [token]=useState(()=>window.location.hash.slice(1))
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const navigate=useNavigate()
  async function accept() {
    if(!validInvitationToken(token))return
    setBusy(true);setError('')
    try {
      const {error}=await client.rpc('cfa_invitation_accept',{p_token:token})
      if(error)throw error
      navigate('/dashboard',{replace:true})
    } catch {setError('This invitation could not be accepted. Verify that this is the intended, confirmed account and that the link is current.')}
    finally {setBusy(false)}
  }
  return <section className="studio-panel grid gap-3"><h1>Accept workspace invitation</h1>
    <p>Continue only when the signed-in account matches the invited email.</p>
    {!validInvitationToken(token)&&<p>Invitation link unavailable. Contact the workspace owner.</p>}
    {error&&<p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="studio-primary" disabled={busy||!validInvitationToken(token)} onClick={()=>void accept()}>Accept invitation</button>
      <Link className="studio-link" to="/dashboard">Back to studio</Link>
    </div>
  </section>
}

export function SpendLimits({client,workspace}:{client:SupabaseClient;workspace:string}) {
  const [limits,setLimits]=useState<Limits|null>(null)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [reload,refresh]=useState(0)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_spend_limits',{p_workspace:workspace}).abortSignal(abort.signal).then(({data,error})=>{
      if(abort.signal.aborted)return
      if(error)setError('Credit limits could not be loaded.')
      else setLimits(data as Limits)
    })
    return ()=>abort.abort()
  },[client,workspace,reload])
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!limits)return
    const form=new FormData(event.currentTarget)
    const values=Object.fromEntries(caps.map((cap)=>[cap,String(form.get(cap)??'').trim()||null]))
    if(!window.confirm('Save these enforced platform credit limits?'))return
    setBusy(true);setError('');setStatus('')
    try {
      const {error}=await client.rpc('cfa_set_spend_limits',{p_workspace:workspace,p_revision:limits.revision,p_limits:values})
      if(error)throw error
      setStatus('Enforced wallet limits saved. Existing reservations remain in effect.');refresh((n)=>n+1)
    } catch {setError('Could not save the limits. Refresh and check your finance role and revision.')}
    finally {setBusy(false)}
  }
  return <section className="grid gap-3 rounded-card border border-line p-4">
    <h3>Enforced platform credit limits</h3>
    <p className="text-sm text-muted">Blank means no cap. New reservations consume budget immediately. Daily and monthly windows use UTC. External and BYOK usage are outside this policy.</p>
    {limits&&<form className="grid gap-2 sm:grid-cols-2" key={limits.revision} onSubmit={(event)=>void submit(event)}>
      {caps.map((cap)=><label key={cap}>{cap.replaceAll('_',' ')} credits<input type="number" name={cap} min="0" step=".000001"
        defaultValue={limits[cap]??''} /></label>)}
      <button className="studio-primary w-fit" disabled={busy}>Save enforced limits</button>
    </form>}
    {status&&<p role="status">{status}</p>}{error&&<p role="alert">{error}</p>}
    {error&&<button className="studio-secondary w-fit" onClick={()=>{setError('');refresh((n)=>n+1)}}>Refresh limits</button>}
  </section>
}
