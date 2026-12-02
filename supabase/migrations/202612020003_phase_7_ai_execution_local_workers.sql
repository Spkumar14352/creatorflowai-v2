begin;
alter table public.generation_jobs add column execution_mode text not null default 'platform_managed'
 check(execution_mode in ('platform_managed','byok','local'));

create table public.ai_text_execution_policy (
 workspace_id uuid primary key references public.workspaces(id),
 openai_byok_enabled boolean not null default false,
 local_enabled boolean not null default false
);
create table public.ai_local_workers (
 id uuid primary key,
 workspace_id uuid not null references public.workspaces(id),
 label text not null check(length(label) between 1 and 80),
 model text not null check(model ~ '^[a-zA-Z0-9_.:/-]{1,120}$'),
 token_hash text not null unique check(token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null default now()+interval '30 days',
 revoked_at timestamptz,
 last_seen_at timestamptz
);
create table public.ai_text_executions (
 job_id uuid primary key references public.generation_jobs(id),
 workspace_id uuid not null references public.workspaces(id),
 provider text not null check(provider in ('openai','ollama')),
 model text not null,
 credential_revision integer,
 worker_id uuid references public.ai_local_workers(id),
 lease uuid,
 lease_until timestamptz,
 stage text not null default 'queued' check(stage in ('queued','dispatching','completed','failed','reconciliation','cancelled')),
 provider_reference text,
 input_tokens integer check(input_tokens>=0),
 output_tokens integer check(output_tokens>=0),
 check((provider='openai' and credential_revision is not null and worker_id is null) or
       (provider='ollama' and credential_revision is null and worker_id is not null))
);
alter table public.ai_text_execution_policy enable row level security;
alter table public.ai_local_workers enable row level security;
alter table public.ai_text_executions enable row level security;
revoke all on public.ai_text_execution_policy,public.ai_local_workers,public.ai_text_executions from public,anon,authenticated,service_role;

create function public.cfa_ai_authorized(p_brand uuid,p_actor uuid,p_byok boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.brands b
  join public.brand_members m on m.brand_id=b.id and m.workspace_id=b.workspace_id
  join public.workspace_members w on w.user_id=m.user_id and w.workspace_id=m.workspace_id
  where b.id=p_brand and b.archived_at is null and w.user_id=p_actor
    and (case when p_byok then m.role='manager' and w.role in ('owner','manager','billing')
      else m.role in ('manager','creator') end));
$$;

create function public.cfa_ai_local_worker_manage(p_workspace uuid,p_id uuid,p_action text,
 p_label text default null,p_model text default null,p_hash text default null)
returns uuid language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 if public.cfa_settings_role(p_workspace,auth.uid()) is distinct from 'owner' then
  raise exception 'Workspace owner required' using errcode='42501'; end if;
 if p_action='revoke' then
  update public.ai_local_workers set revoked_at=now() where id=p_id and workspace_id=p_workspace and revoked_at is null;
  if not found then raise exception 'Worker unavailable' using errcode='22023'; end if;
 elsif p_action='register' then
  if not exists(select 1 from public.ai_text_execution_policy where workspace_id=p_workspace and local_enabled)
    or (select count(*) from public.ai_local_workers where workspace_id=p_workspace and revoked_at is null and expires_at>now())>=5
    or (select count(*) from public.settings_audit where workspace_id=p_workspace and action='ai_worker_register'
      and created_at>now()-interval '1 hour')>=10 then
   raise exception 'Local registration unavailable' using errcode='42501'; end if;
  insert into public.ai_local_workers(id,workspace_id,label,model,token_hash) values(p_id,p_workspace,trim(p_label),p_model,p_hash);
 else raise exception 'Unknown worker action' using errcode='22023'; end if;
 insert into public.settings_audit(workspace_id,actor,action,target)
 values(p_workspace,auth.uid(),'ai_worker_'||p_action,p_id::text);
 return p_id;
end;
$$;

create function public.cfa_ai_execution_options(p_brand uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('byokRevision',case when p.openai_byok_enabled and public.cfa_ai_authorized(b.id,auth.uid(),true)
   and c.state='verified_auth' and c.wrapped is not null then c.revision end,
   'models',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.model_key,'languages',m.capabilities->'languages') order by m.model_key)
    from public.provider_models m where p.openai_byok_enabled and public.cfa_ai_authorized(b.id,auth.uid(),true)
      and m.enabled and m.verified_at<=now() and m.capability='assistant_text' and m.provider='openai'
      and m.capabilities->>'byok_text_ready'='true'),'[]'::jsonb),
   'workers',coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'label',w.label,'model',w.model,'seen',w.last_seen_at))
    from public.ai_local_workers w where p.local_enabled and public.cfa_ai_authorized(b.id,auth.uid(),false)
      and w.workspace_id=b.workspace_id and w.revoked_at is null and w.expires_at>now()),'[]'::jsonb))
 from public.brands b left join public.ai_text_execution_policy p using(workspace_id)
 left join public.ai_credentials c on c.workspace_id=b.workspace_id and c.provider='openai'
 where b.id=p_brand and public.cfa_can_read_brand(b.id);
$$;

create function public.cfa_ai_enqueue_text(p_brand uuid,p_conversation uuid,p_request uuid,p_prompt text,
 p_format text,p_language text,p_mode text,p_target uuid,p_revision integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); scope uuid; model text; chat public.conversations%rowtype;
 prior uuid; message uuid:=gen_random_uuid(); key uuid:=gen_random_uuid();
begin
 if coalesce(p_mode,'') not in ('byok','local') or not public.cfa_ai_authorized(p_brand,actor,p_mode='byok') then
  raise exception 'Generation authority required' using errcode='42501'; end if;
 if p_request is null or p_target is null or coalesce(length(trim(p_prompt)),0) not between 1 and 6000
   or coalesce(p_format,'') not in ('ideas','script','documentary','scenes','narration','seo','plan','repurpose','translation')
   or coalesce(p_language,'') !~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$'
   or (p_mode='byok' and p_revision is null) or (p_mode='local' and p_revision is not null) then
  raise exception 'Invalid text request' using errcode='22023'; end if;
 select workspace_id into strict scope from public.brands where id=p_brand;
 perform 1 from public.workspaces where id=scope for update;
 select * into chat from public.conversations where id=p_conversation and brand_id=p_brand and owner_id=actor for update;
 if not found or not exists(select 1 from public.projects where id=chat.project_id and brand_id=p_brand and archived_at is null) then
  raise exception 'Active conversation project required' using errcode='42501'; end if;
 select j.id into prior from public.generation_jobs j join public.ai_text_executions e on e.job_id=j.id
  join public.assistant_requests r on r.job_id=j.id join public.conversation_messages m on m.id=r.prompt_message_id
  where j.idempotency_key='ai-text:'||p_request::text and j.approved_by=actor and j.brand_id=p_brand
    and j.execution_mode=p_mode and r.conversation_id=p_conversation and r.format=p_format and r.language=p_language
    and m.content=trim(p_prompt) and e.credential_revision is not distinct from p_revision
    and (case when p_mode='byok' then j.model_id=p_target else e.worker_id=p_target end);
 if found then return prior; end if;
 if (select count(*) from public.ai_text_executions e join public.generation_jobs j on j.id=e.job_id
   where e.workspace_id=scope and (e.stage in ('queued','dispatching') or j.created_at>now()-interval '1 hour'))>=20 then
  raise exception 'Text queue rate limit' using errcode='54000'; end if;
 if p_mode='byok' then
  select m.model_key into model from public.provider_models m cross join public.ai_text_execution_policy p
   join public.ai_credentials c on c.workspace_id=p.workspace_id and c.provider='openai'
   where p.workspace_id=scope and p.openai_byok_enabled and c.state='verified_auth' and c.wrapped is not null and c.revision=p_revision
    and m.id=p_target and m.provider='openai' and m.capability='assistant_text' and m.enabled and m.verified_at<=now()
    and m.capabilities->>'byok_text_ready'='true' and m.capabilities->'languages' @> jsonb_build_array(p_language);
 else
  select w.model into model from public.ai_local_workers w join public.ai_text_execution_policy p using(workspace_id)
   where w.id=p_target and w.workspace_id=scope and p.local_enabled and w.revoked_at is null and w.expires_at>now()
     and w.last_seen_at>now()-interval '5 minutes';
 end if;
 if model is null then raise exception 'Execution option unavailable' using errcode='22023'; end if;
 insert into public.conversation_messages(id,brand_id,conversation_id,role,content)
 values(message,p_brand,p_conversation,'user',trim(p_prompt));
 insert into public.generation_jobs(id,brand_id,project_id,job_type,status,idempotency_key,approved_by,approved_at,model_id,execution_mode)
 values(key,p_brand,chat.project_id,'assistant_text','queued','ai-text:'||p_request::text,actor,now(),
  case when p_mode='byok' then p_target end,p_mode);
 insert into public.assistant_requests(job_id,brand_id,conversation_id,prompt_message_id,format,language)
 values(key,p_brand,p_conversation,message,p_format,p_language);
 insert into public.ai_text_executions(job_id,workspace_id,provider,model,credential_revision,worker_id)
 values(key,scope,case when p_mode='byok' then 'openai' else 'ollama' end,model,p_revision,case when p_mode='local' then p_target end);
 insert into public.job_events(brand_id,job_id,event_type) values(p_brand,key,'queued');
 return key;
end;
$$;

create function public.cfa_ai_claim_text(p_model text,p_worker_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid; token uuid:=gen_random_uuid(); worker public.ai_local_workers%rowtype;
 request public.ai_text_executions%rowtype; credential public.ai_credentials%rowtype;
begin
 if p_worker_hash is not null then
  select w.* into worker from public.ai_local_workers w join public.ai_text_execution_policy p using(workspace_id)
  where w.token_hash=p_worker_hash and w.revoked_at is null and w.expires_at>clock_timestamp() and p.local_enabled
    and w.model=p_model for update of w;
  if not found then raise exception 'Local worker unavailable' using errcode='42501'; end if;
  update public.ai_local_workers set last_seen_at=now() where id=worker.id;
  if exists(select 1 from public.ai_text_executions where worker_id=worker.id and stage='dispatching' and lease_until>now())
   then return null; end if;
 end if;

 with expired as (
  update public.ai_text_executions set stage='reconciliation',lease=null,lease_until=null
   where stage='dispatching' and lease_until<=now() and model=p_model and worker_id is not distinct from worker.id
   returning job_id
 ) update public.generation_jobs j set status='failed' from expired where j.id=expired.job_id;

 select e.job_id into selected from public.ai_text_executions e join public.generation_jobs j on j.id=e.job_id
   join public.ai_text_execution_policy p on p.workspace_id=e.workspace_id
   where e.stage='queued' and e.model=p_model and e.worker_id is not distinct from worker.id
     and j.status='queued' and public.cfa_ai_authorized(j.brand_id,j.approved_by,e.provider='openai')
     and exists(select 1 from public.projects x where x.id=j.project_id and x.brand_id=j.brand_id and x.archived_at is null)
     and (case when worker.id is not null then p.local_enabled else p.openai_byok_enabled and exists(
       select 1 from public.ai_credentials c join public.provider_models m on m.id=j.model_id
       where c.workspace_id=e.workspace_id and c.provider='openai' and c.wrapped is not null and c.state='verified_auth'
         and c.revision=e.credential_revision and m.enabled and m.verified_at<=now() and m.model_key=e.model
         and m.provider='openai' and m.capability='assistant_text' and m.capabilities->>'byok_text_ready'='true') end)
   order by j.created_at,j.id for update of e skip locked limit 1;
 if selected is null then return null; end if;
 select * into request from public.ai_text_executions where job_id=selected;
 if worker.id is null then
  select * into credential from public.ai_credentials where workspace_id=request.workspace_id and provider='openai'
    and revision=request.credential_revision and state='verified_auth' and wrapped is not null for share;
  if not found then return null; end if;
 end if;
 update public.ai_text_executions set stage='dispatching',lease=token,lease_until=now()+interval '5 minutes' where job_id=selected;
 update public.generation_jobs set status='processing' where id=selected;
 insert into public.job_events(brand_id,job_id,event_type) select brand_id,id,'claimed' from public.generation_jobs where id=selected;
 return (select jsonb_build_object('id',selected,'lease',token,'model',request.model,
    'mode',case when worker.id is null then 'byok' else 'local' end,
    'format',r.format,'language',r.language,'prompt',m.content,
    'credential',case when worker.id is null then jsonb_build_object('workspace',request.workspace_id,
     'wrapped',credential.wrapped,'revision',credential.revision,'keyVersion',credential.key_version) end)
  from public.assistant_requests r join public.conversation_messages m on m.id=r.prompt_message_id where r.job_id=selected);
end;
$$;

create function public.cfa_ai_finish_text(p_job uuid,p_lease uuid,p_worker_hash text,p_plan jsonb,p_reference text,
 p_input integer,p_output integer,p_outcome text)
returns uuid language plpgsql security definer set search_path='' as $$
declare job public.generation_jobs%rowtype; request public.ai_text_executions%rowtype; q public.assistant_requests%rowtype;
 result uuid; version integer; allowed boolean;
begin
 select * into request from public.ai_text_executions where job_id=p_job and stage='dispatching'
   and lease=p_lease and lease_until>clock_timestamp() for update;
 if not found or (request.worker_id is null and p_worker_hash is not null) or
   (request.worker_id is not null and not exists(select 1 from public.ai_local_workers w
    join public.ai_text_execution_policy p using(workspace_id) where w.id=request.worker_id and p.local_enabled
    and w.token_hash=p_worker_hash and w.revoked_at is null and w.expires_at>now()))
  then raise exception 'Text execution lease unavailable' using errcode='42501'; end if;
 if coalesce(p_outcome,'') not in ('completed','failed','reconciliation') or
   (p_reference is not null and (request.provider<>'openai' or p_reference !~ '^resp_[a-zA-Z0-9_-]{8,180}$' or (request.provider_reference is not null and request.provider_reference<>p_reference)))
   or (p_outcome='completed' and request.provider='openai' and p_reference is null)
   or (p_outcome='completed' and not coalesce(public.cfa_valid_assistant_plan(p_plan),false))
   or (p_outcome<>'completed' and p_plan is not null)
   or coalesce(p_input,0) not between 0 and 10000000 or coalesce(p_output,0) not between 0 and 10000000
   then raise exception 'Invalid execution result' using errcode='22023'; end if;
 select * into strict job from public.generation_jobs where id=p_job for update;
 select * into strict q from public.assistant_requests where job_id=p_job;
 allowed:=public.cfa_ai_authorized(job.brand_id,job.approved_by,request.provider='openai') and exists(
   select 1 from public.projects where id=job.project_id and brand_id=job.brand_id and archived_at is null);
 if p_outcome='completed' and not allowed then p_outcome:='reconciliation'; end if;
 if p_outcome='completed' then
  perform 1 from public.conversations where id=q.conversation_id and brand_id=q.brand_id for update;
  select coalesce(max(version_no),0)+1 into version from public.production_plans where conversation_id=q.conversation_id;
  insert into public.production_plans(brand_id,conversation_id,project_id,version_no,plan,status)
   values(q.brand_id,q.conversation_id,job.project_id,version,
    jsonb_build_object('title',p_plan->'title','body',p_plan->'body','sections',p_plan->'sections',
     'modelJobId',p_job,'format',q.format,'language',q.language,'mode',job.execution_mode),'draft')
   returning id into result;
  insert into public.conversation_messages(brand_id,conversation_id,role,content)
   values(q.brand_id,q.conversation_id,'assistant',(p_plan->>'title')||E'\n\n'||(p_plan->>'body'));
 end if;
 update public.ai_text_executions set stage=p_outcome,provider_reference=coalesce(provider_reference,p_reference),input_tokens=p_input,output_tokens=p_output,
  lease=null,lease_until=null where job_id=p_job;
 update public.generation_jobs set status=case when result is null then 'failed' else 'completed' end,
  assistant_plan_id=result,progress=case when result is not null then 100 end where id=p_job;
 insert into public.job_events(brand_id,job_id,event_type,safe_details) values(job.brand_id,p_job,p_outcome,
  jsonb_strip_nulls(jsonb_build_object('mode',job.execution_mode,'inputTokens',p_input,'outputTokens',p_output)));
 return result;
end;
$$;

create function public.cfa_ai_worker_list(p_workspace uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('enabled',exists(select 1 from public.ai_text_execution_policy where workspace_id=p_workspace and local_enabled),
  'workers',coalesce((select jsonb_agg(to_jsonb(w)) from (
   select id,label,model,expires_at,last_seen_at,revoked_at from public.ai_local_workers
   where workspace_id=p_workspace order by expires_at desc,id limit 20
  ) w),'[]'::jsonb))
 where public.cfa_settings_role(p_workspace,auth.uid())='owner';
$$;

revoke all on function public.cfa_ai_authorized(uuid,uuid,boolean),public.cfa_ai_local_worker_manage(uuid,uuid,text,text,text,text),
 public.cfa_ai_execution_options(uuid),public.cfa_ai_enqueue_text(uuid,uuid,uuid,text,text,text,text,uuid,integer),
 public.cfa_ai_claim_text(text,text),public.cfa_ai_finish_text(uuid,uuid,text,jsonb,text,integer,integer,text),
 public.cfa_ai_worker_list(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_ai_local_worker_manage(uuid,uuid,text,text,text,text),public.cfa_ai_execution_options(uuid),
 public.cfa_ai_enqueue_text(uuid,uuid,uuid,text,text,text,text,uuid,integer),public.cfa_ai_worker_list(uuid) to authenticated;
grant execute on function public.cfa_ai_claim_text(text,text),public.cfa_ai_finish_text(uuid,uuid,text,jsonb,text,integer,integer,text) to service_role;

-- Attribution is established before the existing exact-offer RPC reserves any credits.
create table public.ai_workflow_attribution (
 request_key text primary key,
 workflow_id uuid not null references public.workflow_runs(id),
 task_id uuid not null references public.agent_tasks(id),
 actor uuid not null references auth.users(id),
 plan_hash text not null,
 created_at timestamptz not null default now()
);
create index ai_workflow_attribution_workflow on public.ai_workflow_attribution(workflow_id);
alter table public.ai_workflow_attribution enable row level security;
revoke all on public.ai_workflow_attribution from public,anon,authenticated,service_role;

create function public.cfa_workflow_assistant_options(p_brand uuid,p_conversation uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(choices)),'[]'::jsonb) from (
  select w.id,w.template_key,w.budget,w.plan_hash
  from public.conversations c join public.workflow_runs w on w.brand_id=c.brand_id and w.project_id=c.project_id
  where c.id=p_conversation and c.brand_id=p_brand and c.owner_id=auth.uid()
    and public.cfa_ai_authorized(p_brand,auth.uid(),true)
    and w.budget>0 and w.state in ('queued','running','awaiting_configuration')
    and public.cfa_agent_has_checkpoint(w.id)
  order by w.created_at desc,w.id limit 30
 ) choices;
$$;

create function public.cfa_submit_workflow_assistant(p_brand uuid,p_conversation uuid,p_request uuid,p_prompt text,
 p_format text,p_language text,p_research uuid,p_price uuid,p_credits numeric,p_workflow uuid,p_plan_hash text)
returns uuid language plpgsql security definer set search_path='' as $$
declare caller_id uuid:=auth.uid(); wallet uuid; task uuid; wf public.workflow_runs%rowtype;
 key_for_request text:='assistant:'||p_request::text;
begin
 if not public.cfa_ai_authorized(p_brand,caller_id,true) or p_request is null then
  raise exception 'Paid workflow authority required' using errcode='42501'; end if;
 select a.id into wallet from public.brands b join public.credit_accounts a on a.workspace_id=b.workspace_id where b.id=p_brand;
 perform 1 from public.conversations where id=p_conversation and brand_id=p_brand and owner_id=caller_id for update;
 perform 1 from public.credit_accounts where id=wallet for update;
 select w.* into wf from public.workflow_runs w join public.conversations c
   on c.project_id=w.project_id and c.brand_id=w.brand_id
  where w.id=p_workflow and w.brand_id=p_brand and c.id=p_conversation and c.owner_id=caller_id
   and w.state in ('queued','running','awaiting_configuration') and w.plan_hash=p_plan_hash for share of w;
 if not found or not public.cfa_agent_has_checkpoint(p_workflow) or wf.budget<=0 then
  raise exception 'Authorize the exact workflow plan first' using errcode='42501'; end if;
 select id into task from public.agent_tasks where workflow_id=p_workflow and brand_id=p_brand
   and task_spec->>'role'=case when p_format='script' then 'scriptwriter' when p_format='scenes' then 'storyboard' end
   order by ordinal limit 1;
 if task is null then raise exception 'No corresponding workflow task' using errcode='22023'; end if;
 if exists(select 1 from public.generation_jobs j where j.idempotency_key=key_for_request)
  and not exists(select 1 from public.ai_workflow_attribution a where a.request_key=key_for_request and a.workflow_id=p_workflow
    and a.task_id=task and a.actor=caller_id and a.plan_hash=p_plan_hash)
  then raise exception 'Existing offer cannot be attributed' using errcode='23505'; end if;
 insert into public.ai_workflow_attribution(request_key,workflow_id,task_id,actor,plan_hash)
 values(key_for_request,p_workflow,task,caller_id,p_plan_hash) on conflict do nothing;
 if not exists(select 1 from public.ai_workflow_attribution a where a.request_key=key_for_request and a.workflow_id=p_workflow
    and a.task_id=task and a.actor=caller_id and a.plan_hash=p_plan_hash)
  then raise exception 'Workflow attribution mismatch' using errcode='23505'; end if;
 return public.cfa_submit_assistant(p_brand,p_conversation,p_request,p_prompt,p_format,p_language,p_research,p_price,p_credits);
end;
$$;

create function public.cfa_enforce_workflow_credit_cap()
returns trigger language plpgsql security definer set search_path='' as $$
declare wf uuid; ceiling numeric; spent numeric;
begin
 select a.workflow_id,w.budget into wf,ceiling from public.generation_jobs j
 join public.ai_workflow_attribution a on a.request_key=j.idempotency_key
 join public.workflow_runs w on w.id=a.workflow_id where j.id=new.job_id;
 if not found then return new; end if;
 perform 1 from public.credit_accounts where id=new.account_id for update;
 select coalesce(sum(case when r.closed_at is null then r.credits else coalesce(r.actual_credits,r.credits) end),0)
 into spent from public.ai_workflow_attribution a join public.generation_jobs j on j.idempotency_key=a.request_key
 join public.production_reservations r on r.job_id=j.id
 where a.workflow_id=wf and r.account_id=new.account_id;
 if spent+new.credits>ceiling then raise exception 'Workflow credit ceiling exceeded' using errcode='23514'; end if;
 return new;
end;
$$;

create trigger cfa_enforce_workflow_credit_cap before insert on public.production_reservations
 for each row execute function public.cfa_enforce_workflow_credit_cap();

revoke all on function public.cfa_enforce_workflow_credit_cap(),
 public.cfa_submit_workflow_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric,uuid,text),
 public.cfa_workflow_assistant_options(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_submit_workflow_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric,uuid,text),
 public.cfa_workflow_assistant_options(uuid,uuid) to authenticated;


create table public.ai_storyboard_checkpoints (
 task_id uuid primary key references public.agent_tasks(id),
 workflow_id uuid not null references public.workflow_runs(id),
 brand_id uuid not null,
 project_id uuid not null,
 storyboard_id uuid not null,
 content_hash text not null,
 plan_hash text not null,
 attached_by uuid not null references auth.users(id),
 attached_at timestamptz not null default now(),
 foreign key(brand_id,project_id,storyboard_id) references public.blueprint_versions(brand_id,project_id,id)
);
alter table public.ai_storyboard_checkpoints enable row level security;
revoke all on public.ai_storyboard_checkpoints from public,anon,authenticated,service_role;

create function public.cfa_ai_storyboard_choices(p_brand uuid,p_task uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(items)),'[]'::jsonb) from (
  select b.id,b.version_no,b.content_hash from public.agent_tasks t
  join public.workflow_runs w on w.id=t.workflow_id and w.brand_id=t.brand_id
  join public.blueprint_versions b on b.brand_id=w.brand_id and b.project_id=w.project_id
  where t.id=p_task and t.brand_id=p_brand and t.task_spec->>'title'='Reviewed storyboard'
   and t.task_spec->>'role'='fact-verification' and t.state in ('pending','blocked')
   and public.cfa_creative_writer(p_brand,true) is not null and b.reviewed_at is not null
  order by b.version_no desc limit 30
 ) items;
$$;

create or replace function public.cfa_agent_has_checkpoint(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.workflow_runs w join public.workflow_checkpoints c on c.workflow_id=w.id and c.brand_id=w.brand_id
    join public.projects p on p.id=w.project_id and p.brand_id=w.brand_id and p.archived_at is null
    join public.brands b on b.id=w.brand_id and b.archived_at is null
    join public.brand_members bm on bm.brand_id=w.brand_id and bm.user_id=c.approved_by and bm.workspace_id=b.workspace_id
    join public.workspace_members wm on wm.workspace_id=b.workspace_id and wm.user_id=bm.user_id
    where w.id=p_id and c.checkpoint_type='plan_v1' and c.artifact_hash=w.plan_hash and c.approved_at is not null
      and bm.role in ('manager','creator')
      and not exists(select 1 from public.ai_storyboard_checkpoints h
       join public.blueprint_versions v on v.id=h.storyboard_id and v.brand_id=h.brand_id
       where h.workflow_id=w.id and (h.plan_hash is distinct from w.plan_hash or v.content_hash is distinct from h.content_hash
        or v.reviewed_at is null or not exists(select 1 from public.brand_members r
         join public.workspace_members m using(workspace_id,user_id)
         where r.brand_id=w.brand_id and r.user_id=v.reviewed_by and r.role in ('manager','reviewer')))));
$$;

create function public.cfa_ai_attach_storyboard(p_brand uuid,p_task uuid,p_storyboard uuid,p_content_hash text)
returns void language plpgsql security definer set search_path='' as $$
declare task public.agent_tasks%rowtype; wf public.workflow_runs%rowtype; source public.blueprint_versions%rowtype;
 refs jsonb; output jsonb; digest text;
begin
 if public.cfa_creative_writer(p_brand,true) is null then raise exception 'Brand manager required' using errcode='42501'; end if;
 select w.* into wf from public.workflow_runs w join public.agent_tasks t on t.workflow_id=w.id and t.brand_id=w.brand_id
  where t.id=p_task and t.brand_id=p_brand and w.state in ('queued','running','awaiting_configuration') for update of w;
 if not found or not public.cfa_agent_has_checkpoint(wf.id) then raise exception 'Authorized workflow required' using errcode='42501'; end if;
 select * into strict task from public.agent_tasks where id=p_task for update;
 if task.task_spec->>'role' is distinct from 'fact-verification' or task.task_spec->>'title' is distinct from 'Reviewed storyboard'
   or task.state not in ('pending','blocked')
   or exists(select 1 from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id
     where d.task_id=task.id and parent.state<>'completed')
 then raise exception 'Checkpoint is not eligible' using errcode='22023'; end if;
 select v.* into source from public.blueprint_versions v
   join public.brand_members r on r.brand_id=v.brand_id and r.user_id=v.reviewed_by
   join public.workspace_members m using(workspace_id,user_id)
 where v.id=p_storyboard and v.brand_id=p_brand and v.project_id=wf.project_id
  and v.content_hash=p_content_hash and v.reviewed_at is not null and r.role in ('manager','reviewer') for share of v,r,m;
 if not found then raise exception 'Current reviewed storyboard required' using errcode='42501'; end if;
 insert into public.ai_storyboard_checkpoints(task_id,workflow_id,brand_id,project_id,storyboard_id,content_hash,plan_hash,attached_by)
 values(task.id,wf.id,p_brand,wf.project_id,source.id,source.content_hash,wf.plan_hash,auth.uid());
 select coalesce(jsonb_agg(jsonb_build_object('id',parent.id,'hash',parent.artifact_hash) order by parent.ordinal),'[]') into refs
 from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id where d.task_id=task.id;
 output:=jsonb_build_object('id',task.id,'version',1,'workflowId',wf.id,'planHash',wf.plan_hash,
 'definitionVersion',task.task_spec->'definitionVersion','promptVersion',task.task_spec->'promptVersion','dependencies',refs,
 'research',wf.plan->'research','seo',wf.plan->'seo','storyboardId',source.id,'storyboardHash',source.content_hash,
 'data',jsonb_build_object('summary','Human-reviewed storyboard revision '||source.version_no::text,
 'checklist',jsonb_build_array('Exact project and storyboard checksum verified against the current reviewer authorization.')));
 digest:=encode(sha256(convert_to(output::text,'UTF8')),'hex');
 update public.agent_tasks set state='completed',completed_at=now(),safe_error=null,artifact=output,artifact_hash=digest
 where id=task.id;
 insert into public.agent_events(brand_id,workflow_id,task_id,actor,event,details)
 values(p_brand,wf.id,task.id,auth.uid(),'storyboard_attached',jsonb_build_object('artifactHash',digest));
 perform public.cfa_agent_reconcile(wf.id);
end;
$$;

revoke all on function public.cfa_ai_storyboard_choices(uuid,uuid),public.cfa_ai_attach_storyboard(uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_ai_storyboard_choices(uuid,uuid),public.cfa_ai_attach_storyboard(uuid,uuid,uuid,text)
 to authenticated;
create or replace function public.cfa_claim_assistant(p_model text)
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
      and not exists(select 1 from public.ai_workflow_attribution wa join public.workflow_runs w on w.id=wa.workflow_id
       where wa.request_key=j.idempotency_key and (wa.plan_hash is distinct from w.plan_hash
         or w.state not in ('queued','running','awaiting_configuration') or not public.cfa_agent_has_checkpoint(w.id)
         or not public.cfa_ai_authorized(j.brand_id,j.approved_by,true)))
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

create function public.cfa_ai_cancel_text(p_brand uuid,p_job uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 update public.ai_text_executions e set stage='cancelled'
 where e.job_id=p_job and e.stage='queued' and exists(select 1 from public.generation_jobs j
  where j.id=e.job_id and j.brand_id=p_brand and j.approved_by=auth.uid()
    and public.cfa_can_read_brand(p_brand));
 if not found then raise exception 'Queued draft unavailable' using errcode='42501'; end if;
 update public.generation_jobs set status='cancelled' where id=p_job;
 insert into public.job_events(brand_id,job_id,event_type) values(p_brand,p_job,'cancelled');
end;
$$;
revoke all on function public.cfa_ai_cancel_text(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_ai_cancel_text(uuid,uuid) to authenticated;
create function public.cfa_ai_text_status(p_brand uuid,p_job uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('mode',j.execution_mode,'stage',e.stage,'inputTokens',e.input_tokens,'outputTokens',e.output_tokens)
 from public.ai_text_executions e join public.generation_jobs j on j.id=e.job_id
 where j.id=p_job and j.brand_id=p_brand and j.approved_by=auth.uid() and public.cfa_can_read_brand(p_brand);
$$;
revoke all on function public.cfa_ai_text_status(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_ai_text_status(uuid,uuid) to authenticated;

create function public.cfa_ai_byok_dispatch_allowed(p_job uuid,p_lease uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ai_text_executions e join public.generation_jobs j on j.id=e.job_id
  join public.ai_credentials c on c.workspace_id=e.workspace_id and c.provider='openai'
  join public.ai_text_execution_policy p on p.workspace_id=e.workspace_id
  join public.provider_models m on m.id=j.model_id
  join public.projects x on x.id=j.project_id and x.brand_id=j.brand_id
  where e.job_id=p_job and e.provider='openai' and e.stage='dispatching' and e.lease=p_lease and e.lease_until>now()
   and p.openai_byok_enabled and c.revision=e.credential_revision and c.state='verified_auth' and c.wrapped is not null
   and public.cfa_ai_authorized(j.brand_id,j.approved_by,true) and x.archived_at is null
   and m.provider='openai' and m.capability='assistant_text' and m.model_key=e.model
   and m.enabled and m.verified_at<=now() and m.capabilities->>'byok_text_ready'='true');
$$;
create function public.cfa_ai_report_openai(p_job uuid,p_lease uuid,p_reference text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_reference,'') !~ '^resp_[a-zA-Z0-9_-]{8,180}$' then
  raise exception 'Invalid response reference' using errcode='22023'; end if;
 update public.ai_text_executions set provider_reference=p_reference where job_id=p_job and lease=p_lease
  and stage='dispatching' and provider='openai' and lease_until>clock_timestamp()
  and (provider_reference is null or provider_reference=p_reference);
 if not found then raise exception 'Execution lease unavailable' using errcode='42501'; end if;
end;
$$;
revoke all on function public.cfa_ai_byok_dispatch_allowed(uuid,uuid),public.cfa_ai_report_openai(uuid,uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_ai_byok_dispatch_allowed(uuid,uuid),public.cfa_ai_report_openai(uuid,uuid,text) to service_role;
commit;
