begin;

alter table public.generation_jobs add column assistant_plan_id uuid;
alter table public.generation_jobs add constraint generation_assistant_plan_fk
  foreign key(brand_id,assistant_plan_id) references public.production_plans(brand_id,id);
do $$
declare item record;
begin
  for item in select conname from pg_constraint where conrelid='public.generation_jobs'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%completed%' and pg_get_constraintdef(oid) like '%output_version_id%'
  loop execute format('alter table public.generation_jobs drop constraint %I',item.conname); end loop;
end;
$$;
alter table public.generation_jobs add constraint generation_completed_artifact_check check (
  status<>'completed' or (case when job_type='assistant_text' then assistant_plan_id is not null else output_version_id is not null end));

create table public.assistant_requests (
  job_id uuid primary key references public.generation_jobs(id),
  brand_id uuid not null,
  conversation_id uuid not null,
  prompt_message_id uuid not null references public.conversation_messages(id),
  research_brief_id uuid,
  history jsonb not null default '[]',
  format text not null,
  language text not null,
  foreign key (brand_id,conversation_id) references public.conversations(brand_id,id),
  foreign key (brand_id,research_brief_id) references public.research_briefs(brand_id,id)
);
alter table public.assistant_requests enable row level security;
revoke all on public.assistant_requests from public,anon,authenticated,service_role;

drop policy generation_jobs_read on public.generation_jobs;
create policy generation_jobs_read on public.generation_jobs for select to authenticated using (
  public.cfa_can_read_brand(brand_id) and (job_type <> 'assistant_text' or approved_by = (select auth.uid())));
drop policy job_events_read on public.job_events;
create policy job_events_read on public.job_events for select to authenticated using (
  public.cfa_can_read_brand(brand_id) and exists(select 1 from public.generation_jobs j where j.id=job_id));
drop policy job_attempts_read on public.job_attempts;
create policy job_attempts_read on public.job_attempts for select to authenticated using (
  public.cfa_can_read_brand(brand_id) and exists(select 1 from public.generation_jobs j where j.id=job_id));

create table public.assistant_handoffs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null,
  plan_id uuid not null,
  target text not null,
  destination_id uuid not null,
  foreign key (brand_id,plan_id) references public.production_plans(brand_id,id),
  unique(plan_id,target)
);
alter table public.assistant_handoffs enable row level security;
revoke all on public.assistant_handoffs from public,anon,authenticated,service_role;
grant select on public.assistant_handoffs to authenticated;
create policy assistant_handoffs_read on public.assistant_handoffs for select to authenticated using (
  public.cfa_can_read_brand(brand_id) and exists(select 1 from public.production_plans p where p.id=plan_id));

create function public.cfa_create_conversation(p_brand uuid,p_project uuid,p_id uuid,p_title text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Assistant access required' using errcode='42501'; end if;
  if p_id is null or coalesce(length(trim(p_title)),0) not between 1 and 120
    then raise exception 'Invalid title' using errcode='22023'; end if;
  if p_project is not null and not exists(select 1 from public.projects where brand_id=p_brand and id=p_project and archived_at is null)
    then raise exception 'Project unavailable' using errcode='P0002'; end if;
  insert into public.conversations(id,brand_id,project_id,owner_id,title) values(p_id,p_brand,p_project,auth.uid(),trim(p_title))
    on conflict(id) do nothing;
  if not exists(select 1 from public.conversations where id=p_id and brand_id=p_brand and owner_id=auth.uid()
    and project_id is not distinct from p_project and title=trim(p_title))
    then raise exception 'Conversation identifier already used' using errcode='23505'; end if;
  return p_id;
end;
$$;

create function public.cfa_save_assistant_note(p_brand uuid,p_conversation uuid,p_id uuid,p_text text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if public.cfa_creative_writer(p_brand,false) is null or not exists(
    select 1 from public.conversations where id=p_conversation and brand_id=p_brand and owner_id=auth.uid())
    then raise exception 'Assistant access required' using errcode='42501'; end if;
  if p_id is null or coalesce(length(trim(p_text)),0) not between 1 and 6000
    then raise exception 'Invalid message' using errcode='22023'; end if;
  insert into public.conversation_messages(id,brand_id,conversation_id,role,content)
    values(p_id,p_brand,p_conversation,'user',trim(p_text)) on conflict(id) do nothing;
  if not exists(select 1 from public.conversation_messages where id=p_id and brand_id=p_brand
    and conversation_id=p_conversation and role='user' and content=trim(p_text))
    then raise exception 'Message identifier already used' using errcode='23505'; end if;
  return p_id;
end;
$$;

create function public.cfa_valid_assistant_plan(p_plan jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare section jsonb;
begin
  if jsonb_typeof(p_plan) is distinct from 'object' then return false; end if;
  if length(p_plan::text)>48000
    or jsonb_typeof(p_plan->'title') is distinct from 'string' or coalesce(length(trim(p_plan->>'title')),0) not between 1 and 160
    or jsonb_typeof(p_plan->'body') is distinct from 'string' or length(p_plan->>'body')>9000
    or jsonb_typeof(p_plan->'sections') is distinct from 'array'
    or (p_plan ? 'language' and coalesce(p_plan->>'language','') !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$')
    or exists (select 1 from jsonb_object_keys(p_plan) as field where field not in
      ('title','body','sections','language','format','sourceDraftId','modelJobId','researchVersionId')) then return false; end if;
  if jsonb_array_length(p_plan->'sections')>20 then return false; end if;
  for section in select value from jsonb_array_elements(p_plan->'sections') loop
    if jsonb_typeof(section) is distinct from 'object' or jsonb_typeof(section->'heading') is distinct from 'string'
      or jsonb_typeof(section->'text') is distinct from 'string' or length(section->>'heading')>160 or length(section->>'text')>2000
    then return false; end if;
  end loop;
  return true;
end;
$$;

create function public.cfa_save_assistant_plan(p_brand uuid,p_conversation uuid,p_id uuid,p_base uuid,p_plan jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare chat public.conversations%rowtype; version integer; inherited jsonb;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Assistant access required' using errcode='42501'; end if;
  select * into chat from public.conversations where id=p_conversation and brand_id=p_brand and owner_id=auth.uid() for update;
  if not found then raise exception 'Conversation unavailable' using errcode='42501'; end if;
  if p_id is null or not public.cfa_valid_assistant_plan(p_plan)
    then raise exception 'Invalid structured draft' using errcode='22023'; end if;
  if p_base is not null then
    select plan into inherited from public.production_plans where id=p_base and conversation_id=p_conversation and brand_id=p_brand;
    if not found then raise exception 'Source draft unavailable' using errcode='P0002'; end if;
  end if;
  if exists(select 1 from public.production_plans where id=p_id and conversation_id=p_conversation and brand_id=p_brand)
  then return p_id; end if;
  select coalesce(max(version_no),0)+1 into version from public.production_plans where conversation_id=p_conversation;
  insert into public.production_plans(id,brand_id,conversation_id,project_id,version_no,plan,status)
    values(p_id,p_brand,p_conversation,chat.project_id,version,
      (p_plan-'sourceDraftId'-'modelJobId'-'researchVersionId') || jsonb_strip_nulls(jsonb_build_object(
        'sourceDraftId',p_base,'researchVersionId',inherited->'researchVersionId')),'draft');
  return p_id;
end;
$$;

create function public.cfa_assistant_offers(p_brand uuid)
returns table(model_id uuid,model_key text,price_id uuid,credits numeric,languages jsonb)
language sql stable security definer set search_path='' as $$
  select m.id,m.model_key,p.id,p.rate,m.capabilities->'languages' from public.provider_models m join public.pricing_rates p on p.model_id=m.id
  where public.cfa_can_read_brand(p_brand) and m.provider='openai' and m.capability='assistant_text' and m.enabled
    and m.verified_at <= now() and m.capabilities->>'worker_ready'='true'
    and p.unit='credit_per_assistant_request' and p.verified_at<=now() and p.valid_from<=now() and (p.valid_until is null or p.valid_until>now());
$$;

create function public.cfa_submit_assistant(p_brand uuid,p_conversation uuid,p_request uuid,p_prompt text,
  p_format text,p_language text,p_research uuid,p_price uuid,p_credits numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); chat public.conversations%rowtype; account_key uuid; offer record;
  prior public.generation_jobs%rowtype; message_key uuid; job_key uuid; recent jsonb;
begin
  select a.id into account_key from public.brands b join public.brand_members bm on bm.brand_id=b.id and bm.workspace_id=b.workspace_id
    join public.workspace_members wm on wm.workspace_id=b.workspace_id and wm.user_id=bm.user_id
    join public.credit_accounts a on a.workspace_id=b.workspace_id
    where b.id=p_brand and b.archived_at is null and bm.user_id=actor and bm.role='manager' and wm.role in ('owner','manager','billing')
    for share of b,bm,wm;
  if not found then raise exception 'Paid assistant authority required' using errcode='42501'; end if;
  select * into chat from public.conversations where id=p_conversation and brand_id=p_brand and owner_id=actor for update;
  if not found or chat.project_id is null or not exists(
    select 1 from public.projects where id=chat.project_id and brand_id=p_brand and archived_at is null)
  then raise exception 'An active linked project is required' using errcode='22023'; end if;
  if p_request is null or coalesce(length(trim(p_prompt)),0) not between 1 and 6000 or p_credits is null
    or coalesce(p_format,'') not in ('ideas','script','documentary','scenes','image','video','thumbnail','carousel','narration','seo','plan','repurpose','research')
    or coalesce(p_language,'') !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$'
    or (p_research is not null and not exists(select 1 from public.research_briefs
      where id=p_research and brand_id=p_brand and (project_id is null or project_id=chat.project_id)))
  then raise exception 'Invalid assistant request' using errcode='22023'; end if;

  perform 1 from public.credit_accounts where id=account_key for update;
  select * into prior from public.generation_jobs where idempotency_key='assistant:'||p_request::text;
  if found then
    if prior.brand_id=p_brand and prior.approved_by=actor and exists (
      select 1 from public.assistant_requests q
      join public.conversation_messages m on m.id=q.prompt_message_id
      join public.production_reservations r on r.job_id=q.job_id
      where q.job_id=prior.id and q.conversation_id=p_conversation and q.research_brief_id is not distinct from p_research
        and q.format=p_format and q.language=p_language and m.content=trim(p_prompt) and r.pricing_id=p_price and r.credits=p_credits
    ) then return prior.id; end if;
    raise exception 'Assistant request identifier already used' using errcode='23505';
  end if;

  select * into offer from public.cfa_assistant_offers(p_brand) q where q.price_id=p_price;
  if not found or offer.credits is distinct from p_credits then raise exception 'Verified price changed' using errcode='22023'; end if;
  if not exists(select 1 from public.provider_models where id=offer.model_id and capabilities->'languages' @> jsonb_build_array(p_language))
    then raise exception 'Provider language is not verified' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('role',role,'content',left(content,2000)) order by created_at,id) into recent
    from (select role,content,created_at,id from public.conversation_messages
      where brand_id=p_brand and conversation_id=p_conversation
      order by created_at desc,id desc limit 8) history;
  message_key:=gen_random_uuid();
  insert into public.conversation_messages(id,brand_id,conversation_id,role,content)
    values(message_key,p_brand,p_conversation,'user',trim(p_prompt));
  job_key:=public.cfa_reserve_generation(p_brand,chat.project_id,null,null,null,'assistant_text',offer.model_id,
    'openai',offer.model_key,p_price,p_credits,account_key,actor,'assistant:'||p_request::text,null);
  insert into public.assistant_requests(job_id,brand_id,conversation_id,prompt_message_id,research_brief_id,format,language,history)
    values(job_key,p_brand,p_conversation,message_key,p_research,p_format,p_language,coalesce(recent,'[]'));
  return job_key;
end;
$$;

create function public.cfa_claim_assistant(p_model text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public.generation_jobs%rowtype; q public.assistant_requests%rowtype; context jsonb; selected_model text;
begin
  select j.* into job from public.generation_jobs j
    join public.production_reservations r on r.job_id=j.id
    join public.provider_models m on m.id=j.model_id
    join public.conversations c on c.owner_id=j.approved_by
    join public.assistant_requests a on a.job_id=j.id and a.conversation_id=c.id
    where j.status='queued' and j.job_type='assistant_text' and r.closed_at is null and r.provider_model=p_model
      and m.provider=r.provider and m.model_key=r.provider_model and m.enabled and m.verified_at<=now()
      and m.capabilities->>'worker_ready'='true'
    order by j.created_at,j.id limit 1 for update of j skip locked;
  if not found then return null; end if;
  select * into strict q from public.assistant_requests where job_id=job.id;
  select provider_model into strict selected_model from public.production_reservations where job_id=job.id;
  select jsonb_build_object('id',b.id,'topic',b.topic,'notes',b.recommendations,'citations',
    (select jsonb_agg(jsonb_build_object('url',s.url,'title',s.title,'excerpt',left(s.evidence->>'excerpt',500)) order by s.position)
     from public.research_sources s where s.brief_id=b.id and s.brand_id=b.brand_id))
    into context from public.research_briefs b where b.id=q.research_brief_id and b.brand_id=q.brand_id;
  update public.generation_jobs set status='processing' where id=job.id;
  insert into public.job_attempts(brand_id,job_id,attempt_no,state) values(job.brand_id,job.id,1,'claimed');
  insert into public.job_events(brand_id,job_id,event_type) values(job.brand_id,job.id,'claimed');
  return jsonb_build_object('id',job.id,'model',selected_model,'format',q.format,'language',q.language,'research',context,
    'history',q.history,'prompt',(select content from public.conversation_messages where id=q.prompt_message_id));
end;
$$;

create function public.cfa_close_assistant(p_job uuid,p_actual numeric,p_plan jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  job public.generation_jobs%rowtype; q public.assistant_requests%rowtype;
  r public.production_reservations%rowtype; result_key uuid; next_version integer; final_state text;
begin
  select * into job from public.generation_jobs where id=p_job and job_type='assistant_text' for update;
  select * into q from public.assistant_requests where job_id=p_job;
  select * into r from public.production_reservations where job_id=p_job for update;
  if job.id is null or q.job_id is null or r.job_id is null or p_actual is null or p_actual<0 or p_actual>r.credits or round(p_actual,6)<>p_actual
    then raise exception 'Invalid assistant reconciliation' using errcode='22023'; end if;
  if r.closed_at is not null then
    if r.actual_credits=p_actual and ((job.assistant_plan_id is null) = (p_plan is null)) then return job.assistant_plan_id; end if;
    raise exception 'Assistant reconciliation already closed' using errcode='22023';
  end if;
  if job.status<>'processing' then raise exception 'Assistant job is not claimed' using errcode='22023'; end if;
  if (p_plan is not null or p_actual>0) and not exists(select 1 from public.job_attempts where job_id=p_job and external_job_id is not null)
    then raise exception 'Confirmed provider reference required' using errcode='22023'; end if;
  if p_plan is not null then
    if not public.cfa_valid_assistant_plan(p_plan) then raise exception 'Invalid provider output' using errcode='22023'; end if;
    perform 1 from public.conversations where id=q.conversation_id and brand_id=q.brand_id for update;
    select coalesce(max(version_no),0)+1 into next_version from public.production_plans where conversation_id=q.conversation_id;
    insert into public.production_plans(brand_id,conversation_id,project_id,version_no,plan,status)
      values(q.brand_id,q.conversation_id,job.project_id,next_version,
        jsonb_build_object('title',p_plan->'title','body',p_plan->'body','sections',p_plan->'sections',
          'modelJobId',p_job,'researchVersionId',q.research_brief_id,'format',q.format,'language',q.language),'draft')
      returning id into result_key;
    insert into public.conversation_messages(brand_id,conversation_id,role,content)
      values(q.brand_id,q.conversation_id,'assistant',(p_plan->>'title') || E'\n\n' || (p_plan->>'body'));
  end if;
  final_state:=case when result_key is null then 'failed' else 'completed' end;
  perform public.cfa_settle_generation(p_job,p_actual,false);
  update public.generation_jobs set status=final_state,assistant_plan_id=result_key,
    progress=case when result_key is not null then 100 else progress end where id=p_job;
  update public.job_attempts set state=final_state,finished_at=now() where job_id=p_job and attempt_no=1;
  insert into public.job_events(brand_id,job_id,event_type) values(q.brand_id,p_job,final_state);
  return result_key;
end;
$$;

revoke all on function public.cfa_valid_assistant_plan(jsonb) from public,anon,authenticated,service_role;
revoke all on function public.cfa_create_conversation(uuid,uuid,uuid,text),public.cfa_save_assistant_note(uuid,uuid,uuid,text),
  public.cfa_save_assistant_plan(uuid,uuid,uuid,uuid,jsonb),public.cfa_assistant_offers(uuid),
  public.cfa_submit_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric) from public,anon,authenticated,service_role;
grant execute on function public.cfa_create_conversation(uuid,uuid,uuid,text),public.cfa_save_assistant_note(uuid,uuid,uuid,text),
  public.cfa_save_assistant_plan(uuid,uuid,uuid,uuid,jsonb),public.cfa_assistant_offers(uuid),
  public.cfa_submit_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric) to authenticated;
revoke all on function public.cfa_claim_assistant(text),public.cfa_close_assistant(uuid,numeric,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cfa_claim_assistant(text),public.cfa_close_assistant(uuid,numeric,jsonb) to service_role;

create function public.cfa_settle_generation(p_job uuid,p_actual numeric,p_retry_safe boolean)
returns void language plpgsql security definer set search_path='' as $$
declare r public.production_reservations%rowtype;
begin
  select * into strict r from public.production_reservations where job_id=p_job for update;
  if r.closed_at is not null or p_actual is null or p_actual<0 or p_actual>r.credits or round(p_actual,6)<>p_actual
  then raise exception 'Invalid credit settlement' using errcode='22023'; end if;
  perform 1 from public.credit_accounts where id=r.account_id for update;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(r.account_id,case when p_actual=0 then 'release' else 'settle' end,r.credits-p_actual,-r.credits,
      'production:close:'||p_job,p_job::text);
  update public.production_reservations set actual_credits=p_actual,retry_safe=p_retry_safe,closed_at=now()
    where job_id=p_job;
end;
$$;
revoke all on function public.cfa_settle_generation(uuid,numeric,boolean) from public,anon,authenticated,service_role;

create or replace function public.cfa_close_scene(
  p_job uuid, p_actual numeric, p_output uuid, p_retry_safe boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.generation_jobs%rowtype;
  reservation public.production_reservations%rowtype;
  finished_status text := case when p_output is null then 'failed' else 'completed' end;
begin
  select * into job from public.generation_jobs where id = p_job and job_type <> 'assistant_text' for update;
  select * into reservation from public.production_reservations where job_id = p_job for update;
  if reservation.job_id is null or job.id is null or p_actual is null or p_retry_safe is null
    or p_actual < 0 or p_actual > reservation.credits or round(p_actual,6) <> p_actual
    or (p_retry_safe and (p_actual <> 0 or p_output is not null)) then
    raise exception 'Invalid production reconciliation' using errcode = '22023';
  end if;
  if reservation.closed_at is not null then
    if reservation.actual_credits = p_actual and job.output_version_id is not distinct from p_output
      and reservation.retry_safe = p_retry_safe then return; end if;
    raise exception 'This job was already reconciled' using errcode = '22023';
  end if;
  if job.status <> 'processing' then raise exception 'Job is not claimed' using errcode = '22023'; end if;
  if (p_actual > 0 or p_output is not null) and not exists (
    select 1 from public.job_attempts
    where job_id = p_job and attempt_no = 1 and external_job_id is not null
  ) then raise exception 'A confirmed provider reference is required' using errcode = '22023'; end if;
  if p_output is not null and not exists (
    select 1 from public.asset_versions v join public.media_assets a on a.brand_id = v.brand_id and a.id = v.asset_id
    where v.id = p_output and v.brand_id = job.brand_id and v.verified_at is not null
      and (case job.job_type
        when 'scene_video' then v.mime_type = 'video/mp4'
        when 'image_generate' then v.mime_type in ('image/png','image/jpeg','image/webp')
        when 'audio_narration' then v.mime_type = 'audio/wav'
        else false end) and a.archived_at is null
  ) then raise exception 'Verified output is unavailable' using errcode = '22023'; end if;

  perform public.cfa_settle_generation(p_job,p_actual,p_retry_safe);
  update public.generation_jobs set status = finished_status, output_version_id = p_output,
    progress = case when p_output is not null then 100 else progress end where id = job.id;
  update public.job_attempts set state = finished_status, finished_at = now() where job_id = job.id and attempt_no = 1;
  if p_output is not null then
    insert into public.project_assets(brand_id,project_id,asset_version_id,purpose)
      values(job.brand_id,job.project_id,p_output,case job.job_type when 'scene_video' then 'generated_scene' else job.job_type end) on conflict do nothing;
  end if;
  insert into public.job_events(brand_id,job_id,event_type,safe_details)
    values(job.brand_id,job.id,finished_status,jsonb_build_object('retrySafe',p_retry_safe));
end;
$$;

create function public.cfa_handoff_assistant_plan(p_brand uuid,p_plan uuid,p_target text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  draft public.production_plans%rowtype; target_id uuid; base_id uuid; kit_id uuid;
  content jsonb; rows jsonb; category text; language text; heading text; body text;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Handoff access required' using errcode='42501'; end if;
  select p.* into draft from public.production_plans p join public.conversations c on c.id=p.conversation_id
    and c.brand_id=p.brand_id where p.id=p_plan and p.brand_id=p_brand and c.owner_id=auth.uid() for update of p;
  if not found then raise exception 'Draft unavailable' using errcode='42501'; end if;
  if not public.cfa_valid_assistant_plan(draft.plan) then raise exception 'Draft is invalid' using errcode='22023'; end if;
  select destination_id into target_id from public.assistant_handoffs where plan_id=p_plan and brand_id=p_brand and target=p_target;
  if found then return target_id; end if;

  heading:=draft.plan->>'title';
  body:=draft.plan->>'body';
  language:=case when coalesce(draft.plan->>'language','') ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$'
    then draft.plan->>'language' else 'en' end;
  if p_target='planner' then
    target_id:=public.cfa_write_planner(p_brand,gen_random_uuid(),'save',heading,left(body,8000),draft.project_id);
  else
    perform 1 from public.projects where brand_id=p_brand and id=draft.project_id and archived_at is null for update;
    if not found then raise exception 'Active linked project required' using errcode='22023'; end if;
    if p_target in ('storyboard','video','documentary') then
      select id into base_id from public.blueprint_versions where brand_id=p_brand and project_id=draft.project_id order by version_no desc limit 1;
      select jsonb_agg(jsonb_build_object('key',gen_random_uuid()::text,'chapter',left(value->>'heading',160),
        'description',left(coalesce(nullif(trim(value->>'text'),''),heading),2000),
        'videoPrompt',left(value->>'text',2000),'narration',case when p_target='documentary' then left(value->>'text',2000) else '' end,
        'durationMs',5000) order by ordinal) into rows
      from jsonb_array_elements(draft.plan->'sections') with ordinality entries(value,ordinal);
      rows:=coalesce(rows,jsonb_build_array(jsonb_build_object('key',gen_random_uuid()::text,'description',
        left(coalesce(nullif(trim(body),''),heading),2000),'durationMs',5000)));
      target_id:=public.cfa_save_blueprint(p_brand,draft.project_id,base_id,rows,false);
    elsif p_target in ('image','thumbnail','carousel','audio') then
      category:=p_target;
      select id into base_id from public.studio_drafts where brand_id=p_brand and project_id=draft.project_id and studio=category
        order by version_no desc limit 1;
      select id into kit_id from public.brand_versions where brand_id=p_brand order by version_no desc limit 1;
      content:=jsonb_build_object('title',heading);
      if category in ('thumbnail','carousel') then
        select jsonb_agg(jsonb_build_object('id',gen_random_uuid()::text,'headline',left(coalesce(nullif(trim(value->>'heading'),''),heading),160),
          'body',left(value->>'text',1000),'imageId','') order by ordinal) into rows
          from jsonb_array_elements(draft.plan->'sections') with ordinality entries(value,ordinal);
        content:=content || jsonb_build_object('slides',coalesce(rows,jsonb_build_array(jsonb_build_object(
          'id',gen_random_uuid()::text,'headline',heading,'body',left(body,1000),'imageId',''))));
      elsif category='image' then content:=content || jsonb_build_object('prompt',left(coalesce(nullif(trim(body),''),heading),3000));
      else content:=content || jsonb_build_object('language',language,'narration',left(coalesce(nullif(trim(body),''),heading),5000)); end if;
      target_id:=public.cfa_save_creative_draft(p_brand,draft.project_id,category,base_id,content,kit_id);
    elsif p_target='seo' then
      target_id:=public.cfa_save_research(p_brand,draft.project_id,null,gen_random_uuid(),heading,language,'{}','[]',
        jsonb_build_object('title',heading,'description',left(body,9000)));
    else raise exception 'Invalid handoff target' using errcode='22023'; end if;
  end if;

  insert into public.assistant_handoffs(brand_id,plan_id,target,destination_id) values(p_brand,p_plan,p_target,target_id);
  return target_id;
end;
$$;
revoke all on function public.cfa_handoff_assistant_plan(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.cfa_handoff_assistant_plan(uuid,uuid,text) to authenticated;

create or replace function public.cfa_cancel_queued_scene(p_brand uuid, p_job uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  job public.generation_jobs%rowtype;
  reservation public.production_reservations%rowtype;
begin
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor
      and bm.role = 'manager' and wm.role in ('owner','manager','billing')
    for share of b,bm,wm
  ) then raise exception 'Paid production authority is required' using errcode = '42501'; end if;
  select * into job from public.generation_jobs where id = p_job and brand_id = p_brand for update;
  if not found or (job.job_type='assistant_text' and job.approved_by is distinct from actor)
    then raise exception 'Job is unavailable' using errcode = 'P0002'; end if;
  select * into reservation from public.production_reservations where job_id = job.id for update;
  if not found then raise exception 'Job is unavailable' using errcode = 'P0002'; end if;
  if job.status = 'cancelled' then return; end if;
  if job.status <> 'queued' or reservation.closed_at is not null then
    raise exception 'Only queued jobs can be cancelled here' using errcode = '22023';
  end if;
  perform 1 from public.credit_accounts where id = reservation.account_id for update;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(reservation.account_id,'release',reservation.credits,-reservation.credits,'production:close:'||job.id,job.id::text);
  update public.production_reservations set actual_credits = 0, closed_at = now() where job_id = job.id;
  update public.generation_jobs set status = 'cancelled' where id = job.id;
  insert into public.job_events(brand_id,job_id,event_type) values(p_brand,job.id,'cancelled');
end;
$$;

create function public.cfa_assistant_jobs(p_brand uuid,p_conversation uuid)
returns table(id uuid,status text)
language sql stable security definer set search_path='' as $$
  select j.id,j.status from public.assistant_requests a
  join public.generation_jobs j on j.id=a.job_id
  join public.conversations c on c.id=a.conversation_id and c.brand_id=a.brand_id
  where a.brand_id=p_brand and a.conversation_id=p_conversation and c.owner_id=auth.uid()
    and public.cfa_can_read_brand(p_brand)
  order by j.created_at desc,j.id limit 10;
$$;
revoke all on function public.cfa_assistant_jobs(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_assistant_jobs(uuid,uuid) to authenticated;

commit;
