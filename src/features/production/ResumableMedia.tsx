import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Upload } from 'tus-js-client'

type Session = { id: string; filename: string; mime: string; bytes: number; state: string; expires_at: string }
type Allocation = { id: string; path: string; endpoint: string; signature: string }

export function ResumableMedia({client,brandId,onReady}:{
  client:SupabaseClient;brandId:string;onReady:()=>void
}) {
  const [enabled,setEnabled]=useState(false)
  const [sessions,setSessions]=useState<Session[]>([])
  const [revision,refresh]=useState(0)
  const [file,setFile]=useState<File|null>(null)
  const [selection,setSelection]=useState('')
  const [status,setStatus]=useState('')
  const [busy,setBusy]=useState(false)
  const [transferred,setTransferred]=useState<{sent:number;total:number}|null>(null)
  const current=useRef<Upload|null>(null)
  const activeRequest=useRef(0)
  const pending=useRef<string|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    void client.rpc('cfa_large_media_list',{p_brand:brandId}).abortSignal(abort.signal).then(({data,error})=>{
      if(!abort.signal.aborted&&!error&&data){setEnabled(data.enabled);setSessions(data.sessions)}
    })
    return ()=>abort.abort()
  },[client,brandId,revision])
  useEffect(()=>()=>{activeRequest.current+=1;void current.current?.abort()},[])

  async function operation(action:'queue'|'cancel',id:string) {
    const {error}=await client.functions.invoke('media-resumable',{body:{brandId,id,action}})
    if(error)throw error
    refresh((n)=>n+1)
  }

  async function start() {
    if(!file||busy)return
    const request=++activeRequest.current
    const previous=sessions.find((session)=>session.id===selection)
    if(previous&&(file.name!==previous.filename||file.size!==previous.bytes)) {
      setStatus('Select the same file used to begin this upload.');return
    }
    const id=selection||crypto.randomUUID()
    pending.current=id
    const extension=file.name.toLowerCase().split('.').at(-1)
    const mime=extension==='mp4'?'video/mp4':extension==='wav'?'audio/wav':null
    if(!mime){setStatus('Choose an MP4 or WAV file.');return}
    setBusy(true);setStatus('Requesting a private upload session…')
    try {
      const {data,error}=await client.functions.invoke<Allocation>('media-resumable',{body:{
        brandId,id,action:'initialize',filename:file.name,mime,bytes:file.size,
      }})
      if(request!==activeRequest.current)return
      if(error||!data)throw new Error()
      setSelection(id);refresh((n)=>n+1)
      // Store resumable URLs but never store the signed credential. A new session token is requested each time.
      const head=await crypto.subtle.digest('SHA-256',await file.slice(0,65536).arrayBuffer())
      const prefix=Array.from(new Uint8Array(head),(byte)=>byte.toString(16).padStart(2,'0')).join('')
      const upload=new Upload(file,{
        endpoint:data.endpoint,chunkSize:6*1024*1024,retryDelays:[0,1000,3000,5000],removeFingerprintOnSuccess:true,
        fingerprint:async()=>['cfa-media',brandId,id,file.size,file.lastModified,prefix].join('/'),
        headers:{'x-signature':data.signature},
        onBeforeRequest(request) {
          if(new URL(request.getURL(),data.endpoint).origin!==new URL(data.endpoint).origin)throw new Error('Unexpected upload origin')
        },
        metadata:{bucketName:'cfa-private-media',objectName:data.path,contentType:mime},
        onProgress(sent,total){if(request===activeRequest.current)setTransferred({sent,total})},
        onError(){
          if(request!==activeRequest.current)return
          setBusy(false);setStatus('Transfer interrupted. Re-select the original file and resume.')
        },
        onSuccess() {
          if(request!==activeRequest.current)return
          void operation('queue',id).then(()=>{
            setStatus('Upload sent. Validation is queued.');setSelection('');setFile(null)
          },()=>setStatus('Transfer finished. Use Queue validation to resend the confirmation.')).finally(()=>setBusy(false))
        },
      })
      current.current=upload
      const prior=await upload.findPreviousUploads()
      if(prior.length)upload.resumeFromPreviousUpload(prior[0])
      if(request===activeRequest.current){setStatus('Uploading to private storage…');upload.start()}
    } catch {
      if(request!==activeRequest.current)return
      setBusy(false);setStatus('Upload could not be started. Check the configured limits and try again.')
    }
  }

  async function stop(cancel:boolean) {
    activeRequest.current+=1
    try {
      await current.current?.abort()
      if(cancel&&pending.current){
        await operation('cancel',pending.current)
        setSelection('')
        setStatus('Upload cancelled.')
      } else setStatus('Upload paused. Select the same file to resume.')
    } catch {setStatus('Could not confirm cancellation. Refresh the session list.')}
    finally {setBusy(false)}
  }

  if(!enabled)return null
  return <section className="studio-panel grid gap-3">
    <h2>Resumable media upload</h2>
    <p className="text-sm text-muted">MP4 and WAV. Files are available after worker validation. Use the same original file to resume.</p>
    <label>Upload session<select value={selection} disabled={busy} onChange={(event)=>setSelection(event.target.value)}>
      <option value="">New upload</option>
      {sessions.filter((session)=>session.state==='initialized').map((session)=><option key={session.id} value={session.id}>{session.filename}</option>)}
    </select></label>
    <label>Original file<input type="file" accept=".mp4,.wav" disabled={busy}
      onChange={(event)=>{setTransferred(null);setFile(event.target.files?.[0]??null)}} /></label>
    <div className="flex flex-wrap gap-2">
      <button className="studio-primary" disabled={!file||busy} onClick={()=>void start()}>{selection?'Resume upload':'Start upload'}</button>
      {busy&&<button className="studio-secondary" onClick={()=>void stop(false)}>Pause</button>}
      {busy&&<button className="studio-secondary" onClick={()=>void stop(true)}>Cancel transfer</button>}
      <button className="studio-secondary" disabled={busy} onClick={()=>{refresh((n)=>n+1);onReady()}}>Refresh media status</button>
    </div>
    {transferred&&<progress aria-label="Uploaded bytes" value={transferred.sent} max={transferred.total} />}
    {status&&<p role="status">{status}</p>}
    <ul className="grid gap-2 text-sm">
      {sessions.map((session)=><li key={session.id} className="flex flex-wrap items-center gap-2">
        <span className="break-all">{session.filename} · {session.state} · {(session.bytes/1048576).toFixed(1)} MiB</span>
        {session.state==='initialized'&&<button className="studio-secondary" disabled={busy} onClick={()=>{
          void operation('queue',session.id).catch(()=>setStatus('Could not confirm validation queue.'))
        }}>Queue validation</button>}
        {['initialized','queued'].includes(session.state)&&<button className="studio-secondary" disabled={busy} onClick={()=>{
          void operation('cancel',session.id).catch(()=>setStatus('Could not cancel this session.'))
        }}>Cancel session</button>}
      </li>)}
    </ul>
  </section>
}
