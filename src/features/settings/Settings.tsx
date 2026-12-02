import {LocalWorkers} from '../ai/LocalWorkers'
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react'
import {Link,useSearchParams} from 'react-router-dom'
import type {SupabaseClient,User} from '@supabase/supabase-js'
import {appearances,readAppearance,type Appearance} from '../../app/appearance'
import {AccountMfa} from '../security/AccountMfa'
import {Invitations,SpendLimits} from '../security/WorkspaceSecurity'
import {formats} from '../studio/data'
import {contentLanguages,noticeCategories,providerDirectory,settingsSnapshot,suggestModel,type Credential,type Model,type Snapshot} from './data'

const sections=['Profile','Security','Appearance & language','Workspace','Team','AI providers','Local AI','Models & routing','Integrations','Notifications','Privacy & storage'] as const
const label=(name:string)=>name.replaceAll('_',' ')
const displayDate=(value:string|null)=>value?new Date(value).toLocaleString():'No recorded verification'
const zones=[...new Set(['UTC','Asia/Kolkata',...Intl.supportedValuesOf('timeZone')])]
type Run=(work:()=>Promise<unknown>,notice:string)=>Promise<void>
const languages=Object.entries(contentLanguages)
const roles=['owner','manager','creator','reviewer','publisher','viewer','billing']
function Language({name,value,onChange}:{name:string;value:string;onChange:(value:string)=>void}) {
  return <label>{name}<select value={value} onChange={(event)=>onChange(event.target.value)}>
    {languages.map(([id,name])=><option value={id} key={id}>{name}</option>)}
  </select></label>
}
function Zone({value,onChange}:{value:string;onChange:(value:string)=>void}) {
  return <label>Time zone<select value={value} onChange={(event)=>onChange(event.target.value)}>
    {[...new Set([value,...zones])].map((zone)=><option key={zone}>{zone}</option>)}</select></label>
}
function Panel({title,children}:{title:string;children:ReactNode}) {
  return <section className="studio-panel grid min-w-0 gap-4"><h2>{title}</h2>{children}</section>
}
async function imagePreview(file:File) {
  if(file.size>4*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('Choose a PNG, JPEG or WebP up to 4 MiB')
  const image=await createImageBitmap(file)
  try {
    if(image.width>4096||image.height>4096)throw new Error('Image dimensions exceed 4096 pixels')
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,128/Math.max(image.width,image.height))
    canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale))
    const context=canvas.getContext('2d')
    if(!context)throw new Error('Image conversion unavailable')
    context.drawImage(image,0,0,canvas.width,canvas.height)
    return canvas.toDataURL('image/png')
  } finally {image.close()}
}

function Security({client,user,run,busy}:{client:SupabaseClient;user:User|null;run:Run;busy:boolean}) {
  const [email,setEmail]=useState('')
  const [factors,setFactors]=useState<number|null>(null)
  useEffect(()=>{
    let active=true
    void client.auth.mfa.listFactors().then(({data,error})=>{
      if(active&&!error)setFactors(data.all.filter((factor)=>factor.status==='verified').length)
    },()=>{})
    return ()=>{active=false}
  },[client])
  return <Panel title="Account security">
    <p>{user?.email??'Email unavailable'} · {user?.email_confirmed_at?'Email verified':'Verification unavailable'}</p>
    <p>Authentication methods · {user?.identities?.map((identity)=>identity.provider).join(', ')||'Unavailable'}</p>
    {user?.email&&<form className="grid gap-3" onSubmit={(event)=>{
      event.preventDefault()
      void run(async()=>{const {error}=await client.auth.updateUser({email},{emailRedirectTo:window.location.origin+'/settings'});if(error)throw error},
        'Email change requested. Complete the configured Supabase confirmation.')
    }}>
      <label>New email<input type="email" required maxLength={254} value={email} onChange={(event)=>setEmail(event.target.value)} /></label>
      <button className="studio-secondary w-fit" disabled={busy}>Request email change</button>
    </form>}
    <div className="flex flex-wrap gap-2">
      <button className="studio-secondary" disabled={busy||!user?.email} onClick={()=>void run(async()=>{
        if(!user?.email)throw new Error()
        const {error}=await client.auth.resetPasswordForEmail(user.email,{redirectTo:window.location.origin+'/reset-password'})
        if(error)throw error
      },'Password reset requested. Check your email.')}>Change password by email</button>
      <button className="studio-secondary" disabled={busy} onClick={()=>{
        if(window.confirm('Sign out other sessions?'))void run(async()=>{const {error}=await client.auth.signOut({scope:'others'});if(error)throw error},
          'Other refresh sessions were signed out. Existing access tokens can remain valid until expiry.')
      }}>Sign out other sessions</button>
      <button className="studio-secondary" disabled={busy} onClick={()=>void run(async()=>{
        const {error}=await client.auth.signOut({scope:'local'});if(error)throw error
      },'Signed out.')}>Sign out</button>
    </div>
    <p className="text-sm text-muted">Verified MFA factors · {factors??'Unavailable'}. Active-session details are unavailable here.</p>
    <AccountMfa client={client} />
  </Panel>
}
function ProviderCard({entry,record,busy,editable,action}:{entry:typeof providerDirectory[number];record?:Credential;
  busy:boolean;editable:boolean;action:(action:string,provider:string,revision:number,key?:string)=>void}) {
  const key=useRef<HTMLInputElement>(null)
  const [id,name,capability,supported]=entry
  return <article className="grid gap-2 rounded-card border border-line bg-raised p-4">
    <h3>{name}</h3><p className="text-sm">{capability}</p>
    <p className="text-sm text-muted">{!supported?'Not implemented':record?.state==='verified_auth'?'Authentication verified · BYOK execution disabled':
      record?'Credential · '+label(record.state):'Credential configuration required'}</p>
    {record?.mask&&<p className="text-xs">{record.mask} · Revision {record.revision} · {displayDate(record.verified_at)}</p>}
    {supported&&editable&&<form className="grid gap-2" onSubmit={(event)=>{
      event.preventDefault()
      if(!key.current?.value)return
      const value=key.current.value
      key.current.value=''
      action('save',id,record?.revision??0,value)
    }}>
      <label>{name} API key<input ref={key} type="password" autoComplete="off" minLength={16} maxLength={512} required /></label>
      <div className="flex flex-wrap gap-2">
        <button className="studio-secondary" disabled={busy}>{record?.mask?'Rotate key':'Save key'}</button>
        {record?.mask&&<>
          <button type="button" className="studio-secondary" disabled={busy} onClick={()=>action('verify',id,record.revision)}>Verify connection</button>
          {['disable','delete'].map((item)=><button type="button" key={item} className="studio-secondary capitalize" disabled={busy}
            onClick={()=>{if(window.confirm('Remove the saved key material?'))action(item,id,record.revision)}}>{item}</button>)}
        </>}
      </div>
    </form>}
  </article>
}
function Models({models,mode}:{models:Model[];mode:string}) {
  const [filter,setFilter]=useState('')
  const [language,setLanguage]=useState('')
  const recommendation=filter?suggestModel(models,filter,mode,language||undefined):null
  const list=models.filter((row)=>!filter||row.capability===filter)
  return <Panel title="Models and routing">
    <p>Workspace preference · {mode}. Suggestions use current verified studio offers. Select and authorize the exact offer in its studio.</p>
    <div className="flex flex-wrap items-end gap-3">
      <label>Capability<select value={filter} onChange={(event)=>setFilter(event.target.value)}><option value="">All capabilities</option>
        {['assistant_text','image_generate','scene_video','audio_narration','transcription'].map((value)=><option key={value} value={value}>{label(value)}</option>)}
      </select></label>
      <label>Suggestion language<select value={language} onChange={(event)=>setLanguage(event.target.value)}><option value="">Any verified offer</option>
        {languages.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    </div>
    {filter&&<p>{recommendation?recommendation.provider+' · '+recommendation.model_key+' · '+recommendation.credits+' credits · '+(mode==='economy'?'lowest':'lower median')+' comparable verified rate':
      'No automatic suggestion. Choose a verified offer manually.'}</p>}
    {!list.length&&<p>No verified studio offers in this view.</p>}
    <ul className="divide-y divide-line">{list.map((row)=><li key={row.price_id} className="grid gap-1 py-2 text-sm">
      <strong className="break-all">{row.provider} · {row.model_key}</strong>
      <span>{label(row.capability)} · {row.credits} credits · {row.unit} · Verified {displayDate(row.verified_at)}</span>
      <span className="text-muted">Languages · {row.details.languages?.join(', ')??'Unavailable'}</span>
    </li>)}</ul>
  </Panel>
}
function SettingsForm({data,user,client,workspace,brandId,appearance,apply,models,run,busy,section,setSection}:{
  data:Snapshot;user:User|null;client:SupabaseClient;workspace?:string;brandId?:string;appearance:Appearance;
  apply:(appearance:Appearance)=>void;models:Model[];run:Run;busy:boolean;section:typeof sections[number];setSection:(section:typeof sections[number])=>void
}) {
  const prefs=data.personal?.preferences
  const [personal,setPersonal]=useState({
    name:data.profile?.name??'',category:String(prefs?.creatorCategory??''),appearance:data.personal?.appearance??appearance,
    language:data.personal?.content_language??'en',timezone:data.personal?.timezone??'UTC',
    narration:String(prefs?.narration??'en'),subtitle:String(prefs?.subtitle??'en'),translation:String(prefs?.translation??'en'),
    reducedMotion:prefs?.reducedMotion===true,sidebar:String(prefs?.sidebar??'standard'),
    dateFormat:String(prefs?.dateFormat??'locale'),clock:String(prefs?.clock??'locale'),
    notice:(prefs?.notice??{}) as Record<string,boolean>,
  })
  const ws=data.workspace
  const [draft,setDraft]=useState({name:ws?.name??'',timezone:ws?.timezone??'UTC',brand:ws?.default_brand??'',
    language:ws?.content_language??'en',format:ws?.content_type??'',routing:ws?.routing??'manual',
    project:String(ws?.budget_project??''),workflow:String(ws?.budget_workflow??''),daily:String(ws?.budget_daily??''),
    monthly:String(ws?.budget_monthly??''),low:String(ws?.low_credits??'')})
  const [member,setMember]=useState('')
  const [role,setRole]=useState('viewer')
  const [brand,setBrand]=useState(brandId??'')
  const [brandRole,setBrandRole]=useState('viewer')
  const editor=data.role==='owner'||data.role==='manager'
  const personalField=(key:keyof typeof personal,value:unknown)=>setPersonal((old)=>({...old,[key]:value}))
  const workspaceField=(key:keyof typeof draft,value:string)=>setDraft((old)=>({...old,[key]:value}))
  async function rpc(name:string,args:Record<string,unknown>) {
    const {error}=await client.rpc(name,args)
    if(error)throw error
  }
  function savePersonal(event:FormEvent) {
    event.preventDefault()
    const {name,category,...preferences}=personal
    void run(async()=>{await rpc('cfa_personal_settings',{p_profile:{name,category},p_preferences:preferences});apply(personal.appearance)},'Personal preferences saved.')
  }
  function memberAction(action:string) {
    if(!member||!window.confirm('Apply this membership change?'))return
    void run(()=>rpc('cfa_settings_team',{p_workspace:workspace,p_member:member,p_action:action,
      p_role:action.startsWith('brand')?brandRole:role,p_brand:action.startsWith('brand')?brand:null}),'Membership updated.')
  }
  async function edge(body:Record<string,unknown>) {
    const {data,error}=await client.functions.invoke<{confirmed:boolean;state?:string}>('provider-settings',{body,signal:AbortSignal.timeout(15000)})
    if(error||!data?.confirmed)throw error??new Error('Operation unconfirmed')
    return data
  }
  const save=<button className="studio-primary w-fit" disabled={busy}>Save preferences</button>
  return <>
    <nav aria-label="Settings sections" className="flex flex-wrap gap-2">{sections.map((item)=><button key={item} aria-pressed={section===item}
      className={section===item?'studio-primary':'studio-secondary'} onClick={()=>setSection(item)}>{item}</button>)}</nav>
    {section==='Profile'&&<Panel title="Profile">
      <div className="flex flex-wrap items-center gap-3">
        {data.profile?.avatar?.startsWith('data:image/png;base64,')&&<img className="size-16 rounded-full object-cover" alt="Profile" src={data.profile.avatar} />}
        <label>Profile image<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event)=>{
          const file=event.target.files?.[0]
          event.target.value=''
          if(file)void run(async()=>edge({action:'avatar',image:await imagePreview(file)}),'Profile image saved.')
        }} /></label>
        {data.profile?.avatar&&<button className="studio-secondary" disabled={busy} onClick={()=>void run(()=>edge({action:'avatar',image:null}),'Profile image removed.')}>Remove image</button>}
      </div>
      <form className="grid gap-3" onSubmit={savePersonal}>
        <label>Display name<input maxLength={100} value={personal.name} onChange={(event)=>personalField('name',event.target.value)} /></label>
        <label>Creator category<input maxLength={80} value={personal.category} onChange={(event)=>personalField('category',event.target.value)} /></label>
        <p className="text-sm text-muted">{user?.email??'Email unavailable'} · <Link className="studio-link" to="/settings?section=security" onClick={()=>setSection('Security')}>Account and email settings</Link></p>
        {save}
      </form>
    </Panel>}
    {section==='Security'&&<Security client={client} user={user} run={run} busy={busy} />}
    {section==='Appearance & language'&&<Panel title="Appearance and language">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={savePersonal}>
        <label>Preferred appearance<select value={personal.appearance} onChange={(event)=>personalField('appearance',readAppearance(event.target.value))}>
          {appearances.map((value)=><option key={value}>{value}</option>)}</select></label>
        <label>Sidebar density<select value={personal.sidebar} onChange={(event)=>personalField('sidebar',event.target.value)}>
          <option value="standard">Standard</option><option value="compact">Compact</option></select></label>
        <Language name="Content language" value={personal.language} onChange={(value)=>personalField('language',value)} />
        <Language name="Narration language preference" value={personal.narration} onChange={(value)=>personalField('narration',value)} />
        <Language name="Subtitle language preference" value={personal.subtitle} onChange={(value)=>personalField('subtitle',value)} />
        <Language name="Translation language preference" value={personal.translation} onChange={(value)=>personalField('translation',value)} />
        <Zone value={personal.timezone} onChange={(value)=>personalField('timezone',value)} />
        <label>Date presentation preference<select value={personal.dateFormat} onChange={(event)=>personalField('dateFormat',event.target.value)}>
          <option value="locale">Locale</option><option value="iso">ISO</option></select></label>
        <label>Clock preference<select value={personal.clock} onChange={(event)=>personalField('clock',event.target.value)}>
          <option value="locale">Locale</option><option value="12h">12 hour</option><option value="24h">24 hour</option></select></label>
        <label className="studio-option"><input type="checkbox" checked={personal.reducedMotion}
          onChange={(event)=>personalField('reducedMotion',event.target.checked)} /> Reduce motion</label>
        <p className="text-sm text-muted sm:col-span-2">The interface is English. New drafts use the saved content defaults. Narration, subtitles, translation, date and clock selections are stored preferences.</p>
        {save}
      </form>
    </Panel>}
    {section==='Workspace'&&<Panel title="Workspace and production defaults">
      {!workspace?<p>Join a workspace to configure production defaults.</p>:<form className="grid gap-3" onSubmit={(event)=>{
        event.preventDefault()
        void run(()=>rpc('cfa_write_workspace_settings',{p_workspace:workspace,p_expected:ws?.revision??1,
          p_data:Object.fromEntries(Object.entries(draft).map(([key,value])=>[key,value||null]))}),'Workspace defaults saved.')
      }}>
        <fieldset disabled={!editor||busy} className="grid gap-3 sm:grid-cols-2">
          <label>Workspace name<input required maxLength={100} value={draft.name} onChange={(event)=>workspaceField('name',event.target.value)} /></label>
          <Zone value={draft.timezone} onChange={(value)=>workspaceField('timezone',value)} />
          <label>Default brand<select value={draft.brand} onChange={(event)=>workspaceField('brand',event.target.value)}>
            <option value="">No preference</option>{data.brands?.map((brand)=><option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></label>
          <label>New project format<select value={draft.format} onChange={(event)=>workspaceField('format',event.target.value)}>
            <option value="">Prompt when creating</option>{Object.entries(formats).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
          <Language name="Workspace content language" value={draft.language} onChange={(value)=>workspaceField('language',value)} />
          <label>Model suggestion policy<select value={draft.routing} onChange={(event)=>workspaceField('routing',event.target.value)}>
            {['manual','economy','balanced','premium','local-first'].map((value)=><option key={value}>{value}</option>)}</select></label>
          {(['project','workflow','daily','monthly','low'] as const).map((key)=><label key={key}>{key==='low'?'Low credit threshold':key+' advisory budget'}
            <input type="number" min="0" max="999999999" step="0.000001" value={draft[key]} onChange={(event)=>workspaceField(key,event.target.value)} /></label>)}
        </fieldset>
        <p className="text-sm text-muted">The default brand applies when opening the workspace. Planner uses the workspace time zone for new planning drafts. Budgets are advisory. The low-credit threshold sends an in-app billing notice. Existing studio credit and approval checks still govern execution.</p>
        {data.balance&&<p>{data.balance.available} available credits · {data.balance.reserved} reserved. <Link className="studio-link" to="/billing">Billing and usage</Link></p>}
        {editor&&<button className="studio-primary w-fit" disabled={busy}>Save workspace defaults</button>}
      </form>}
      {workspace&&['owner','billing'].includes(data.role??'')&&<SpendLimits key={workspace} client={client} workspace={workspace} />}
    </Panel>}
    {section==='Team'&&<Panel title="Team and brand access">
      {!data.team?.length&&<p>Member details require workspace manager or owner access.</p>}
      <ul className="divide-y divide-line">{data.team?.map((item)=><li className="grid gap-1 py-2 text-sm" key={item.user}>
        <strong className="break-all">{item.name??item.user} · {item.role}</strong>
        <span>{item.brands.map((membership)=>(data.brands?.find((b)=>b.id===membership.id)?.name??'Brand')+' · '+membership.role).join(', ')||'No visible brand assignments'}</span>
      </li>)}</ul>
      {data.role==='owner'&&<fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>Member<select value={member} onChange={(event)=>setMember(event.target.value)}><option value="">Choose member</option>
          {data.team?.map((item)=><option key={item.user} value={item.user}>{item.name??item.user}</option>)}</select></label>
        <label>Workspace role<select value={role} onChange={(event)=>setRole(event.target.value)}>{roles.map((item)=><option key={item}>{item}</option>)}</select></label>
        <button className="studio-secondary" disabled={!member} onClick={()=>memberAction('role')}>Update workspace role</button>
        <button className="studio-secondary" disabled={!member} onClick={()=>memberAction('remove')}>Remove member</button>
        <label>Brand<select value={brand} onChange={(event)=>setBrand(event.target.value)}><option value="">Choose brand</option>
          {data.brands?.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Brand role<select value={brandRole} onChange={(event)=>setBrandRole(event.target.value)}>
          {roles.filter((value)=>value!=='owner'&&value!=='billing').map((item)=><option key={item}>{item}</option>)}</select></label>
        <button className="studio-secondary" disabled={!member||!brand} onClick={()=>memberAction('brand_role')}>Update brand role</button>
        <button className="studio-secondary" disabled={!member||!brand} onClick={()=>memberAction('brand_remove')}>Remove brand access</button>
      </fieldset>}
      {workspace&&data.role==='owner'&&<Invitations key={workspace} client={client} workspace={workspace} brands={data.brands??[]} />}
      <p className="text-sm text-muted">Workspace and brand roles are managed separately.</p>
    </Panel>}
    {section==='Local AI'&&<Panel title="Local AI">
      {workspace&&data.role==='owner'?<LocalWorkers key={workspace} client={client} workspace={workspace} />:
        <p>Workspace owners manage local AI workers.</p>}
    </Panel>}
    {section==='AI providers'&&<Panel title="AI providers and API keys">
      <p>OpenAI and Replicate support read-only authentication checks when staging is configured. OpenAI text generation requires an enabled workspace policy and a verified model. Provider accounts may incur charges for separately authorized external usage.</p>
      <div className="grid gap-3 lg:grid-cols-2">{providerDirectory.map((entry)=><ProviderCard key={entry[0]} entry={entry}
        record={data.credentials?.find((row)=>row.provider===entry[0])} busy={busy} editable={editor&&Boolean(workspace)}
        action={(action,provider,revision,key)=>void run(()=>edge({workspace,action,provider,revision,key}),action==='verify'?'Connection check recorded. Review the status below.':'Credential settings updated.')} />)}</div>
      <p className="text-sm text-muted">Setup and verification requirements are in the Phase 6B operator guide. Saved keys cannot be displayed.</p>
    </Panel>}
    {section==='Models & routing'&&<Models models={models} mode={ws?.routing??'manual'} />}
    {section==='Integrations'&&<Panel title="Integration directory">
      <dl className="grid gap-3 sm:grid-cols-2">
        <div><dt className="font-semibold">YouTube publishing</dt><dd>{label(data.integrations?.youtubePublishing??'configuration_required')} · <Link className="studio-link" to="/publishing">Manage connection</Link></dd></div>
        <div><dt className="font-semibold">YouTube analytics</dt><dd>{label(data.integrations?.youtubeAnalytics??'configuration_required')} · <Link className="studio-link" to="/analytics">Manage analytics consent</Link></dd></div>
        <div><dt className="font-semibold">Razorpay</dt><dd>{data.integrations?.billingTest?'Test workspace enabled':'Test configuration required'} · <Link className="studio-link" to="/billing">Billing</Link></dd></div>
        <div><dt className="font-semibold">Private Supabase Storage</dt><dd>Workspace files · <Link className="studio-link" to="/media">Media Library</Link></dd></div>
        <div><dt className="font-semibold">Rendering worker</dt><dd>Health unavailable · <Link className="studio-link" to="/queue">Recorded jobs</Link></dd></div>
        <div><dt className="font-semibold">Local AI</dt><dd>Ollama text is available to staging workspaces with an enabled policy and a registered worker. ComfyUI is unavailable.</dd></div>
      </dl>
      {!!data.social?.length&&<ul className="divide-y divide-line">{data.social.map((account)=><li key={account.id} className="grid gap-1 py-2 text-sm">
        <strong>{account.display_name??account.platform} · {label(account.connection_state)}</strong>
        <span>Publishing grant {account.publishing?'on record':'unavailable'} · Analytics grant {account.analytics?'on record':'unavailable'}</span>
        <span className="text-muted">Last verification · {displayDate(account.verified_at)}</span>
      </li>)}</ul>}
      <p className="text-sm text-muted">Instagram, Facebook, TikTok, LinkedIn, customer APIs, n8n, Make, Zapier and custom webhooks are unavailable.</p>
    </Panel>}
    {section==='Notifications'&&<Panel title="Notification preferences">
      <form className="grid gap-3" onSubmit={savePersonal}>
        {noticeCategories.map((value)=><label className="studio-option capitalize" key={value}><input type="checkbox" disabled={value==='billing'}
          checked={value==='billing'||personal.notice[value]!==false} onChange={(event)=>personalField('notice',{...personal.notice,[value]:event.target.checked})} /> {value}</label>)}
        <p className="text-sm text-muted">In-app only. Authorized financial notices stay visible. Quiet hours, email, push and webhooks are unavailable.</p>
        {save}
        {workspace&&<Link className="studio-link" to="/notifications">Open Notification Center</Link>}
      </form>
    </Panel>}
    {section==='Privacy & storage'&&<Panel title="Privacy and recorded storage">
      <p>{data.storage?data.storage.versions+' verified asset versions · '+(data.storage.bytes===null?'No recorded bytes':data.storage.bytes.toLocaleString()+' recorded bytes'):
        'Workspace storage data unavailable'}</p>
      <p className="text-sm text-muted">Generated bytes · {data.storage?.generated?.toLocaleString()??'Unavailable'}. Counts cover accessible brands. Applicable media paths retain the 8 MiB limit.</p>
      <Link className="studio-link" to="/exports">Open authorized project exports</Link>
      <button className="studio-secondary w-fit" disabled={busy} onClick={()=>void run(async()=>{
        const {data,error}=await client.rpc('cfa_personal_export')
        if(error||!data)throw new Error('Export unavailable')
        const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
        const link=document.createElement('a')
        link.href=url;link.download='creatorflowai-personal-data.json';link.click()
        window.setTimeout(()=>URL.revokeObjectURL(url),1000)
      },'Scoped personal data export prepared.')}>Download personal data</button>
      <p>Privacy requests are recorded for manual review. They do not delete records or send an export automatically.</p>
      <div className="flex flex-wrap gap-2">{['account_export','account_deletion',...(data.role==='owner'?['workspace_deletion']:[])].map((kind)=>
        <button className="studio-secondary" disabled={busy} key={kind} onClick={()=>{
          void run(async()=>{
            const target=kind==='workspace_deletion'?workspace:null
            let message='Submit this privacy request for manual review?'
            if(kind!=='account_export'){
              const {data:plan,error}=await client.rpc('cfa_deletion_review',{p_workspace:target})
              if(error||!plan)throw new Error('Deletion review unavailable')
              message+='\nActive generation jobs: '+plan.active_generation_jobs+
                '\nOpen generation reservations: '+plan.open_generation_reservations+
                '\nSole-owner workspaces to transfer: '+plan.owners_to_replace.length+
                '\n\n'+plan.manual_review.join('\n')
            }
            if(!window.confirm(message))return
            await rpc('cfa_settings_request',{p_id:crypto.randomUUID(),p_kind:kind,p_workspace:target})
          },'')
        }}>Request {label(kind)}</button>)}</div>
      <ul className="grid gap-2 text-sm">{data.requests.map((row)=><li key={row.id}>{label(row.kind)} · {label(row.state)} · {displayDate(row.created_at)}</li>)}</ul>
    </Panel>}
  </>
}
export function Settings({client,workspace,brandId,appearance,apply,onSaved}:{
  client:SupabaseClient;workspace?:string;brandId?:string;appearance:Appearance;apply:(value:Appearance)=>void;onSaved:()=>void
}) {
  const [params]=useSearchParams()
  const [section,setSection]=useState<typeof sections[number]>(params.get('section')==='security'?'Security':'Profile')
  const [loaded,setLoaded]=useState(0)
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null)
  const [models,setModels]=useState<Model[]>([])
  const [user,setUser]=useState<User|null>(null)
  const [refresh,setRefresh]=useState(0)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    void settingsSnapshot(client,workspace,controller.signal).then((value)=>{if(!controller.signal.aborted){setSnapshot(value);setLoaded((n)=>n+1)}},
      (failure:Error)=>{if(!controller.signal.aborted)setError(failure.message)})
    if(brandId)void client.rpc('cfa_settings_models',{p_brand:brandId}).abortSignal(controller.signal).then(({data,error})=>{
      if(!controller.signal.aborted&&!error)setModels((data??[]) as Model[])
    })
    void client.auth.getUser().then(({data})=>{if(!controller.signal.aborted)setUser(data.user)})
    return ()=>controller.abort()
  },[client,workspace,brandId,refresh])
  async function run(work:()=>Promise<unknown>,message:string) {
    setBusy(true);setError('');setNotice('')
    try {await work();setNotice(message);setRefresh((n)=>n+1);onSaved()}
    catch(failure){
      const code=(failure as {code?:string})?.code
      setError(code==='42501'?'Your workspace role cannot perform this action.':code==='40001'?'Settings changed. Refresh before saving again.':'Operation could not be confirmed. Check authorization, configuration and input.')
    } finally {setBusy(false)}
  }
  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><h1>Settings</h1><p className="text-muted">{snapshot?.workspace?.name??'Personal account'}</p></div>
      <button className="studio-secondary" disabled={busy} onClick={()=>{setError('');setRefresh((n)=>n+1)}}>Refresh settings</button></header>
    {error&&<p role="alert" className="studio-panel">{error}</p>}
    {notice&&<p role="status" className="studio-panel">{notice}</p>}
    {!snapshot&&!error&&<p role="status">Loading settings…</p>}
    {snapshot&&<SettingsForm key={loaded} section={section} setSection={setSection} data={snapshot} user={user} client={client} workspace={workspace} brandId={brandId}
      appearance={appearance} apply={apply} models={models} run={run} busy={busy} />}
  </div>
}
