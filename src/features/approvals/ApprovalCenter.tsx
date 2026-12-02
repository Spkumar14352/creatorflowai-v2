import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { SupabaseClient } from '@supabase/supabase-js'
import { YoutubeReviewFields, blankYoutube, youtubeMetadata } from './YoutubeReviewFields'
import { getSources, type Source } from '../creative/data'
import type { Project } from '../studio/data'
import { checks,decisionState,loadReviews,orderedDecisions,timeLabel,verifiedPreview,verifiedVideoStream,
  type Comment,type Review,type Reviewer } from './data'

type Scope={client:SupabaseClient;brandId:string}
type Check=keyof typeof checks
const stateLabel:Record<string,string>={
  pending:'Pending',approved:'Approved',rejected:'Rejected',changes_requested:'Changes requested',revoked:'Revoked',legacy:'Legacy request',
}
const titleOf=(row:Review)=>row.reviewed_metadata.submitted?.title||'Legacy review'
const empty=(project='',exp='',asset='')=>({
  kind:asset?'asset':'export',exportId:exp,assetId:asset,project,reviewer:'',predecessor:'',title:'',description:'',licensing:'',
})

function ExactPreview({client,brandId,item,onVerified,onTime,seek}:{client:SupabaseClient;brandId:string;item:Review;
  onVerified?:(ready:boolean)=>void;onTime?:(ms:number)=>void;seek?:number|null}) {
  const [url,setUrl]=useState('')
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  const video=useRef<HTMLVideoElement>(null)
  const mime=item.asset_versions?.mime_type??''
  useEffect(()=>{
    if(!attempt)return
    const controller=new AbortController()
    let temporary=''
    const artifact=item.asset_versions
    if(artifact?.size_bytes&&artifact.size_bytes>8388608&&item.file_checksum){
      void verifiedVideoStream(client,brandId,artifact,item.file_checksum,
        AbortSignal.any([controller.signal,AbortSignal.timeout(90000)])).then((signed)=>{
        if(!controller.signal.aborted){setUrl(signed);onVerified?.(true)}
      },(failure:unknown)=>{
        if(!controller.signal.aborted)setError(failure instanceof Error?failure.message:'Preview unavailable.')
      })
      return()=>controller.abort()
    }
    void verifiedPreview(client,brandId,item,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])).then((blob)=>{
      if(controller.signal.aborted)return
      temporary=URL.createObjectURL(blob)
      setUrl(temporary)
      onVerified?.(true)
    },(failure:unknown)=>{
      if(!controller.signal.aborted) setError(failure instanceof Error?failure.message:'Preview unavailable.')
    })
    return ()=>{controller.abort();if(temporary)URL.revokeObjectURL(temporary)}
  },[attempt,brandId,client,item,onVerified])
  useEffect(()=>{
    if(seek!==null&&seek!==undefined&&video.current&&Number.isFinite(video.current.duration))
      video.current.currentTime=Math.min(seek/1000,video.current.duration)
  },[seek,url])
  return <div className="grid min-w-0 gap-3">
    {!url&&<button className="studio-secondary w-fit" disabled={!item.file_checksum||Boolean(attempt&&!error)} onClick={()=>{
      setError('');onVerified?.(false);setAttempt((n)=>n+1)
    }}>{error?'Retry exact preview':attempt?'Verifying file…':'Load exact preview'}</button>}
    {error&&<p className="text-sm" role="alert">{error}</p>}
    {url&&<>
      {mime==='video/mp4'&&<video controls className="max-h-[28rem] w-full rounded-card bg-black" ref={video} src={url}
        onTimeUpdate={(event)=>onTime?.(Math.round(event.currentTarget.currentTime*1000))} />}
      {mime==='audio/wav'&&<audio controls className="w-full" src={url} />}
      {['image/jpeg','image/png','image/webp'].includes(mime)&&<img className="mx-auto max-h-96 w-auto max-w-full rounded-card"
        src={url} alt={titleOf(item)} />}
      {!['video/mp4','audio/wav','image/jpeg','image/png','image/webp'].includes(mime)&&
        <p className="text-sm text-muted">Open the verified attachment to review this format.</p>}
      <p className="text-xs font-semibold text-accent" role="status">File matches saved SHA-256</p>
      <a className="studio-link break-all text-sm" href={url} download>Download exact file</a>
    </>}
  </div>
}

function ReviewDetails({client,brandId,review,all,reviewers,user,onRefresh,onRevise}:Scope&{
  review:Review;all:Review[];reviewers:Reviewer[];user:string;onRefresh:()=>void;onRevise:()=>void
}) {
  const youtube=review.reviewed_metadata.submitted?.youtube
  const [verified,setVerified]=useState(false)
  const [time,setTime]=useState(0)
  const [seek,setSeek]=useState<number|null>(null)
  const [timestamp,setTimestamp]=useState<number|null>(null)
  const [checksDone,setChecksDone]=useState<Partial<Record<Check,boolean>>>({})
  const [feedback,setFeedback]=useState('')
  const [comment,setComment]=useState('')
  const [comments,setComments]=useState<Comment[]|null>(null)
  const [commentsError,setCommentsError]=useState('')
  const [comparison,setComparison]=useState('')
  const [busy,setBusy]=useState(false)
  const [problem,setProblem]=useState('')
  const [revision,setRevision]=useState(0)
  const request=useRef<{key:string;id:string}|null>(null)
  const state=decisionState(review)
  const eligible=review.assigned_reviewer_id===user&&reviewers.some((item)=>item.id===user)
  const previous=all.find((item)=>item.id===comparison)
  const reviewerName=(id:string|null)=>reviewers.find((item)=>item.id===id)?.display_name??(id?'Member '+id.slice(0,8):'Former member')

  useEffect(()=>{
    const controller=new AbortController()
    void client.from('review_comments').select('id,author_id,body,timestamp_ms,created_at')
      .eq('brand_id',brandId).eq('request_id',review.id).order('created_at').order('id').limit(100)
      .abortSignal(controller.signal).overrideTypes<Comment[],{merge:false}>().then(({data,error})=>{
        if(controller.signal.aborted)return
        if(error)setCommentsError('Could not load comments.')
        else setComments(data)
      },()=>{if(!controller.signal.aborted)setCommentsError('Could not load comments.')})
    return ()=>controller.abort()
  },[brandId,client,review.id,revision])

  async function action(name:string,values:object) {
    const key=JSON.stringify([name,values])
    if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()}
    setBusy(true);setProblem('')
    try {
      const {error}=await client.rpc(name,{p_brand:brandId,p_review:review.id,p_id:request.current.id,...values})
      if(error)throw error
      request.current=null
      if(name==='cfa_review_comment'){setComment('');setTimestamp(null);setRevision((n)=>n+1)}
      else{setFeedback('');onRefresh()}
    } catch(failure) {
      const code=(failure as {code?:string}|null)?.code
      setProblem(code==='42501'?'Your role or reviewer assignment does not allow this action.'
        :code==='22023'?'Check the exact artifact, review checklist, feedback, and current decision.'
          :'Could not confirm this action. Retry using the same input.')
    } finally{setBusy(false)}
  }

  function decide(decision:string) {
    if(!window.confirm(decision==='approved'?'Approve this exact artifact and metadata?':'Record this review decision?'))return
    void action('cfa_review_decide',{p_decision:decision,p_checks:checksDone,p_feedback:feedback.trim()||null})
  }

  return <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
    <div className="grid min-w-0 gap-4">
      <section className="studio-panel grid gap-3">
        <h2>{titleOf(review)}</h2>
        <p className="text-sm text-muted">{stateLabel[state]??state} · Assigned to {reviewerName(review.assigned_reviewer_id)}</p>
        {review.predecessor_id&&<p className="text-xs text-muted">Revision of {review.predecessor_id}</p>}
        <ExactPreview key={review.id} client={client} brandId={brandId} item={review}
          onVerified={setVerified} onTime={setTime} seek={seek} />
        {review.file_checksum&&<dl className="grid gap-2 break-all text-xs">
          <div><dt className="font-bold">Exact export</dt><dd>{review.export_id}</dd></div>
          <div><dt className="font-bold">Asset version</dt><dd>{review.asset_versions?.id??'Unavailable'}</dd></div>
          <div><dt className="font-bold">SHA-256</dt><dd>{review.file_checksum}</dd></div>
        </dl>}
        <label>Compare versions<select value={comparison} onChange={(event)=>setComparison(event.target.value)}>
          <option value="">Select a review from this project</option>
          {all.filter((row)=>row.id!==review.id&&row.exports?.project_id===review.exports?.project_id&&row.file_checksum)
            .map((row)=><option key={row.id} value={row.id}>{titleOf(row)} · {stateLabel[decisionState(row)]}</option>)}
        </select></label>
        {previous&&<section className="grid gap-3 border-t border-line pt-3" aria-label="Comparison artifact">
          <h3 className="font-semibold">{titleOf(previous)}</h3>
          <p className="break-all text-xs text-muted">{previous.file_checksum}</p>
          <p className="text-sm">{previous.file_checksum===review.file_checksum?'Same file checksum':'Different file checksum'}</p>
          <p className="whitespace-pre-wrap break-words text-sm">{previous.reviewed_metadata.submitted?.description}</p>
          <ExactPreview key={previous.id} client={client} brandId={brandId} item={previous} />
        </section>}
      </section>
      <section className="studio-panel grid gap-3">
        <h2>Feedback</h2>
        {commentsError?<><p role="alert">{commentsError}</p><button className="studio-secondary w-fit" onClick={()=>{
          setCommentsError('');setRevision((n)=>n+1)
        }}>Retry comments</button></>:comments===null?<p role="status">Loading comments…</p>
          :comments.length===0?<p className="text-sm text-muted">No comments yet.</p>:<ol className="grid gap-2">
            {comments.map((entry)=><li className="break-words rounded-control bg-raised p-3" key={entry.id}>
              <p className="text-xs text-muted">{reviewerName(entry.author_id)}
                {entry.timestamp_ms!==null&&<> · <button className="studio-link" onClick={()=>setSeek(entry.timestamp_ms)}>{timeLabel(entry.timestamp_ms)}</button></>}
              </p><p className="whitespace-pre-wrap text-sm">{entry.body}</p>
            </li>)}
          </ol>}
        {review.file_checksum&&<form className="grid gap-3" onSubmit={(event)=>{
          event.preventDefault()
          void action('cfa_review_comment',{p_body:comment,p_timestamp:timestamp})
        }}>
          <label>Review comment<textarea required aria-label="Review comment" maxLength={4000} value={comment} onChange={(event)=>setComment(event.target.value)} /></label>
          {review.asset_versions?.mime_type.startsWith('video/')&&verified&&<div className="flex flex-wrap gap-2">
            <button type="button" className="studio-secondary" onClick={()=>setTimestamp(time)}>Use playback time</button>
            {timestamp!==null&&<button type="button" className="studio-secondary" onClick={()=>setTimestamp(null)}>Remove {timeLabel(timestamp)}</button>}
          </div>}
          <button className="studio-secondary w-fit" disabled={busy||!comment.trim()}>Post comment</button>
        </form>}
      </section>
    </div>
    <aside className="grid min-w-0 gap-4">
      <section className="studio-panel grid gap-3">
        <h2>Review inspector</h2>
        <p className="whitespace-pre-wrap break-words text-sm">{review.reviewed_metadata.submitted?.description||'No submitted description.'}</p>
        <p className="whitespace-pre-wrap break-words text-sm"><strong>Licensing evidence</strong><br />
          {review.reviewed_metadata.submitted?.licensing||'No licensing evidence was provided.'}</p>
        {youtube&&<dl className="grid gap-1 break-words rounded-card bg-raised p-3 text-sm">
          <dt className="font-bold">YouTube settings</dt><dd>{youtube.title}</dd><dd className="whitespace-pre-wrap">{youtube.description}</dd>
          <dd>Privacy {youtube.privacy} · Category {youtube.category}</dd>
          <dd>Made for children {youtube.madeForKids?'Yes':'No'} · Synthetic content {youtube.synthetic?'Yes':'No'}</dd>
          {youtube.tags.length>0&&<dd>Tags {youtube.tags.join(', ')}</dd>}
        </dl>}
        {problem&&<p role="alert">{problem}</p>}
        {eligible&&state==='pending'&&<>
          <fieldset className="grid gap-2" disabled={busy}>
            <legend className="mb-2 font-semibold">Quality checklist</legend>
            {Object.entries(checks).map(([key,label])=><label className="studio-option" key={key}>
              <input type="checkbox" checked={checksDone[key as Check]??false} onChange={(event)=>setChecksDone({
                ...checksDone,[key]:event.target.checked,
              })} />{label}</label>)}
          </fieldset>
          <label>Decision feedback<textarea rows={3} value={feedback} maxLength={4000} onChange={(event)=>setFeedback(event.target.value)} /></label>
          <button className="studio-primary" disabled={busy||!verified||!Object.keys(checks).every((key)=>checksDone[key as Check])}
            onClick={()=>decide('approved')}>Approve exact version</button>
          <button className="studio-secondary" disabled={busy||!feedback.trim()} onClick={()=>decide('changes_requested')}>Request changes</button>
          <button className="studio-secondary" disabled={busy||!feedback.trim()} onClick={()=>decide('rejected')}>Reject</button>
        </>}
        {!eligible&&state==='pending'&&<p className="text-sm text-muted">The assigned reviewer records the decision.</p>}
        {eligible&&state==='approved'&&<>
          <label>Revocation reason<textarea rows={3} value={feedback} maxLength={4000} onChange={(event)=>setFeedback(event.target.value)} /></label>
          <button className="studio-secondary" disabled={busy||!feedback.trim()} onClick={()=>decide('revoked')}>Revoke approval</button>
        </>}
        {['changes_requested','rejected','revoked'].includes(state)&&<button className="studio-secondary" onClick={onRevise}>Resubmit revision</button>}
      </section>
      <section className="studio-panel grid gap-3">
        <h2>Decision history</h2>
        {orderedDecisions(review).map((decision)=><div className="break-words border-b border-line pb-2 text-sm" key={decision.id}>
          <p className="font-semibold">{stateLabel[decision.decision]??decision.decision}</p>
          <p className="text-xs text-muted">{reviewerName(decision.reviewer_id)} · {new Date(decision.created_at).toLocaleString()}</p>
          {decision.feedback&&<p className="mt-1 whitespace-pre-wrap">{decision.feedback}</p>}
        </div>)}
        {review.review_decisions.length===0&&<p className="text-sm text-muted">No decisions yet.</p>}
      </section>
    </aside>
  </div>
}

export function ApprovalCenter({client,brandId,projects}:Scope&{projects:Project[]}) {
  const [params]=useSearchParams()
  const [data,setData]=useState<Awaited<ReturnType<typeof loadReviews>>|null>(null)
  const [sources,setSources]=useState<Source[]>([])
  const [form,setForm]=useState(()=>empty(params.get('project')??'',params.get('export')??'',params.get('asset')??''))
  const [withYoutube,setWithYoutube]=useState(params.get('youtube')==='1')
  const [youtubeForm,setYoutubeForm]=useState(blankYoutube)
  const [formOpen,setFormOpen]=useState(()=>Boolean(params.get('export')||params.get('asset')))
  const [selected,setSelected]=useState(params.get('review')??'')
  const [filter,setFilter]=useState('all')
  const [projectFilter,setProjectFilter]=useState(params.get('project')??'')
  const [category,setCategory]=useState('')
  const [search,setSearch]=useState('')
  const [user,setUser]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [revision,setRevision]=useState(0)
  const request=useRef<{key:string;id:string}|null>(null)
  const current=selected?data?.reviews.find((row)=>row.id===selected):data?.reviews[0]
  const active=projects.filter((project)=>!project.archived_at)
  const nameFor=(id:string|null|undefined)=>active.find((project)=>project.id===id)?.name??'Project'
  const refresh=()=>setRevision((n)=>n+1)

  useEffect(()=>{
    const controller=new AbortController()
    void loadReviews(client,brandId,controller.signal).then((rows)=>{
      if(!controller.signal.aborted)setData(rows)
    },(failure:Error)=>{if(!controller.signal.aborted)setError(failure.message)})
    void getSources(client,brandId,controller.signal).then((rows)=>{
      if(!controller.signal.aborted)setSources(rows)
    },()=>{if(!controller.signal.aborted)setError('Could not load verified media choices.')})
    void client.auth.getSession().then(({data})=>{if(!controller.signal.aborted)setUser(data.session?.user.id??'')})
    return ()=>controller.abort()
  },[brandId,client,revision])

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    let youtube
    try { if(withYoutube&&form.kind==='export')youtube=youtubeMetadata(youtubeForm) }
    catch(failure){setError(failure instanceof Error?failure.message:'Invalid YouTube settings.');return}
    const body={p_brand:brandId,p_export:form.kind==='export'?form.exportId||null:null,
      p_asset:form.kind==='asset'?form.assetId||null:null,p_project:form.project||null,
      p_reviewer:form.reviewer||null,p_predecessor:form.predecessor||null,
      p_metadata:{title:form.title,description:form.description,licensing:form.licensing,...(youtube&&{youtube})}}
    const signature=JSON.stringify(body)
    if(request.current?.key!==signature)request.current={key:signature,id:crypto.randomUUID()}
    setBusy(true);setError('')
    void client.rpc('cfa_request_review',{...body,p_id:request.current.id}).then(({data,error})=>{
      if(error||!data) setError(error?.code==='42501'?'Your brand role cannot submit reviews.'
        :'Could not submit this request. Choose a verified artifact, an active project, and an eligible reviewer.')
      else {
        setSelected(String(data));setFormOpen(false);setForm(empty());setWithYoutube(false);setYoutubeForm(blankYoutube);request.current=null;refresh()
      }
    },()=>setError('The request could not be confirmed. Retry using the same inputs.')).then(()=>setBusy(false))
  }

  const visible=data?.reviews.filter((row)=>(filter==='all'||decisionState(row)===filter)
    &&(!projectFilter||row.exports?.project_id===projectFilter)
    &&(!category||(row.asset_versions?.mime_type.split('/')[0]??'other')===category)
    &&(titleOf(row)+' '+nameFor(row.exports?.project_id)).toLowerCase().includes(search.trim().toLowerCase()))
  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-center justify-between gap-4"><h1>Approval Center</h1>
      <button className="studio-primary" onClick={()=>{setForm(empty(params.get('project')??''));setWithYoutube(false);setYoutubeForm(blankYoutube);setFormOpen(!formOpen)}}>
        {formOpen?'Close form':'Submit for review'}
      </button></header>
    {error&&<p className="studio-panel" role="alert">{error} <button className="studio-link" onClick={()=>{setError('');refresh()}}>Retry loading</button></p>}
    {!data&&!error&&<p className="studio-panel" role="status">Loading reviews…</p>}
    {data&&formOpen&&<form className="studio-panel grid gap-3" onSubmit={submit}>
      <h2>{form.predecessor?'Submit a revised version':'New review request'}</h2>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>Artifact source<select value={form.kind} onChange={(event)=>setForm({...form,kind:event.target.value})}>
          <option value="export">Verified export</option><option value="asset">Verified media version</option></select></label>
        {form.kind==='export'?<label>Verified export<select required value={form.exportId} onChange={(event)=>setForm({...form,exportId:event.target.value})}>
          <option value="">Choose export</option>
          {form.exportId&&!data.exports.some((row)=>row.id===form.exportId)&&<option value={form.exportId}>Linked export</option>}
          {data.exports.map((row)=><option key={row.id} value={row.id}>{nameFor(row.project_id)} · {row.export_type} · {row.id.slice(0,8)}</option>)}
        </select></label>:<>
          <label>Verified media version<select required value={form.assetId} onChange={(event)=>setForm({...form,assetId:event.target.value})}>
            <option value="">Choose asset version</option>
            {form.assetId&&!sources.some((row)=>row.id===form.assetId)&&<option value={form.assetId}>Linked media version</option>}
            {sources.map((row)=><option key={row.id} value={row.id}>{row.media_assets.name} · v{row.version_no}</option>)}
          </select></label>
          <label>Linked project<select required value={form.project} onChange={(event)=>setForm({...form,project:event.target.value})}>
            <option value="">Choose project</option>{active.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
        </>}
        <label>Assigned reviewer<select required value={form.reviewer} onChange={(event)=>setForm({...form,reviewer:event.target.value})}>
          <option value="">Choose reviewer</option>
          {data.reviewers.map((row)=><option key={row.id} value={row.id}>{row.display_name} · {row.role}</option>)}
        </select></label>
        <label>Review title<input required maxLength={160} value={form.title} onChange={(event)=>setForm({...form,title:event.target.value})} /></label>
        <label>Metadata and description<textarea rows={3} maxLength={7000} value={form.description}
          onChange={(event)=>setForm({...form,description:event.target.value})} /></label>
        <label>Licensing evidence<textarea rows={3} maxLength={7000} value={form.licensing}
          onChange={(event)=>setForm({...form,licensing:event.target.value})} /></label>
        {form.kind==='export'&&<label className="studio-option"><input type="checkbox" checked={withYoutube}
          onChange={(e)=>setWithYoutube(e.target.checked)} />Review YouTube publishing metadata</label>}
        {form.kind==='export'&&withYoutube&&<YoutubeReviewFields value={youtubeForm} onChange={setYoutubeForm}
          client={client} brand={brandId} project={data.exports.find((item)=>item.id===form.exportId)?.project_id??form.project} />}
      </fieldset>
      <button className="studio-primary w-fit" disabled={busy}>{busy?'Submitting…':'Create review request'}</button>
    </form>}
    {data&&<>
      <section className="studio-panel flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1">Search reviews<input type="search" value={search} onChange={(event)=>setSearch(event.target.value)} /></label>
        <label>Review project<select value={projectFilter} onChange={(event)=>setProjectFilter(event.target.value)}>
          <option value="">All projects</option>{active.map((row)=><option value={row.id} key={row.id}>{row.name}</option>)}
        </select></label>
        <label>Media type<select value={category} onChange={(event)=>setCategory(event.target.value)}>
          <option value="">All media</option><option value="video">Video</option><option value="image">Image</option><option value="audio">Audio</option><option value="application">Attachment</option>
        </select></label>
        <label>Status<select value={filter} onChange={(event)=>setFilter(event.target.value)}>
          <option value="all">All</option>{Object.entries(stateLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>
      </section>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="studio-panel grid gap-3">
          <h2>Review inbox</h2>
          {!visible?.length&&<p className="text-sm text-muted">No matching requests.</p>}
          {visible?.map((row)=><button className="studio-secondary grid justify-items-start break-all text-left" key={row.id}
            aria-pressed={current?.id===row.id} onClick={()=>setSelected(row.id)}>
            <span>{titleOf(row)}</span><span className="text-xs text-muted">{stateLabel[decisionState(row)]??decisionState(row)}</span>
          </button>)}
        </aside>
        {selected&&!current&&<p className="studio-panel" role="status">The selected review is outside the loaded inbox. Select a review or refresh.</p>}
        {current&&<ReviewDetails key={current.id} client={client} brandId={brandId} review={current} all={data.reviews}
          reviewers={data.reviewers} user={user} onRefresh={refresh} onRevise={()=>{
            setForm({...empty(current.exports?.project_id??''),predecessor:current.id,reviewer:current.assigned_reviewer_id??'',
              title:titleOf(current),description:current.reviewed_metadata.submitted?.description??'',
              licensing:current.reviewed_metadata.submitted?.licensing??''})
            setFormOpen(true)
          }} />}
      </div>
    </>}
  </div>
}
