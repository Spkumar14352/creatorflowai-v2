begin;

alter table public.agent_configurations add column revision integer not null default 1,
  add column attempt_limit integer not null default 3 check(attempt_limit between 1 and 3),
  add column timeout_seconds integer not null default 30 check(timeout_seconds between 5 and 30);
alter table public.workflow_runs add column template_key text, add column initiated_by uuid references auth.users(id) on delete set null,
  add column plan_hash text, add column budget numeric(18,6) not null default 0 check(budget>=0),
  add column started_at timestamptz, add column finished_at timestamptz;
alter table public.agent_tasks add column ordinal integer, add column attempts integer not null default 0,
  add column lease uuid, add column lease_until timestamptz,
  add column safe_error text, add column retry_at timestamptz, add column artifact jsonb, add column artifact_hash text,
  add column completed_at timestamptz;
create unique index cfa_agent_task_order on public.agent_tasks(workflow_id,ordinal) where ordinal is not null;
create index cfa_agent_workflow_state on public.workflow_runs(brand_id,state) where template_key is not null;
create index cfa_agent_runnable on public.agent_tasks(workflow_id,state,retry_at) where ordinal is not null;
create index cfa_agent_expired on public.agent_tasks(lease_until) where state='running';
create unique index cfa_agent_plan_checkpoint on public.workflow_checkpoints(workflow_id,checkpoint_type)
  where checkpoint_type='plan_v1';

revoke select,insert,update,delete,truncate on public.agent_tasks,public.task_dependencies,public.agent_configurations,
  public.workflow_runs,public.workflow_checkpoints from public,anon,authenticated,service_role;
grant select on public.task_dependencies,public.agent_configurations,public.workflow_runs,public.workflow_checkpoints to authenticated;
grant select(id,created_at,brand_id,workflow_id,agent_id,state,task_spec,ordinal,attempts,safe_error,artifact,artifact_hash,completed_at)
  on public.agent_tasks to authenticated;

create table public.agent_events(
  id bigint generated always as identity primary key,
  brand_id uuid not null references public.brands(id), workflow_id uuid, task_id uuid,
  actor uuid references auth.users(id) on delete set null,
  event text not null, details jsonb not null default '{}', created_at timestamptz not null default now(),
  foreign key (brand_id,workflow_id) references public.workflow_runs(brand_id,id),
  foreign key (brand_id,task_id) references public.agent_tasks(brand_id,id)
);
alter table public.agent_events enable row level security;
revoke all on public.agent_events from public,anon,authenticated,service_role;
grant select on public.agent_events to authenticated;
create policy cfa_agent_events_read on public.agent_events for select to authenticated using(public.cfa_can_read_brand(brand_id));
create index cfa_agent_events_brand on public.agent_events(brand_id,id desc);

-- The first lane contains executable, zero-external-spend work. Unsupported steps remain explicit.
create function public.cfa_agent_templates()
returns jsonb language sql immutable set search_path='' as $$
  select '{
    "readiness":[["orchestrator","Project scope",[]],["project-manager","Project record",[1]],["research","Saved research",[1]],["budget-controller","Budget boundary",[1]],["workflow-planner","Review brief",[2,3,4]],["qa","Review checklist",[5]],["monitoring","Runtime summary",[6]],["triage","Operator handoff",[7]]],
    "export-readiness":[["rendering","Render handoff",[]],["seo","SEO evidence",[]],["qa","Review checklist",[1,2]],["publishing","Verify approved exports",[3]]],
    "short":[["research","Research",[]],["strategy","Content strategy",[1]],["scriptwriter","Script brief",[2]],["storyboard","Storyboard brief",[3]],["fact-verification","Reviewed storyboard",[4]],["prompt","Generation preparation",[5]],["video","Production",[6]],["rendering","Rendering coordination",[7]],["compliance","Final content approval",[8]],["publishing","Publishing preparation",[9]]],
    "documentary":[["research","Research",[]],["fact-verification","Fact review",[1]],["strategy","Outline",[2]],["scriptwriter","Chapters and script",[3]],["storyboard","Storyboard brief",[4]],["fact-verification","Reviewed storyboard",[5]],["prompt","Production preparation",[6]],["editing","Timeline",[7]],["rendering","Rendering coordination",[8]],["compliance","Final content approval",[9]],["publishing","Publishing preparation",[10]]],
    "thumbnail":[["project-manager","Video topic",[]],["thumbnail","Thumbnail concept",[1]],["prompt","Prompt brief",[2]],["image","Creative draft",[3]],["compliance","Human review",[4]],["rendering","Export coordination",[5]]],
    "carousel":[["research","Saved research",[]],["carousel","Slide content",[1]],["image","Carousel draft",[2]],["qa","Quality review",[3]],["rendering","Export coordination",[4]]],
    "promotion":[["fact-verification","Verified product information",[]],["strategy","Marketing strategy",[1]],["scriptwriter","Advertisement script brief",[2]],["storyboard","Storyboard brief",[3]],["image","Creative draft",[4]],["compliance","Review",[5]]],
    "telugu":[["research","Saved tool or repository references",[]],["fact-verification","Source verification",[1]],["translation","Telugu script",[2]],["storyboard","Scene plan",[3]],["voiceover","Voiceover draft",[4]],["subtitle","Subtitle draft",[5]],["thumbnail","Thumbnail draft",[6]],["seo","SEO package review",[7]],["compliance","Final review",[8]]]
  }'::jsonb
$$;

create function public.cfa_agent_supported(p_role text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_role in ('orchestrator','project-manager','workflow-planner','budget-controller','research','strategy',
   'scriptwriter','storyboard','prompt','seo','qa','rendering','publishing','monitoring','triage'),false)
$$;

create function public.cfa_configure_agent(p_brand uuid,p_role text,p_enabled boolean,p_attempts integer,p_seconds integer,p_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare saved integer; affected uuid;
begin
  if public.cfa_creative_writer(p_brand,true) is null then raise exception 'Brand manager required' using errcode='42501'; end if;
  if not public.cfa_agent_supported(p_role) or p_enabled is null or p_attempts is null or p_seconds is null
    or p_revision is null or p_attempts not between 1 and 3 or p_seconds not between 5 and 30
    then raise exception 'Capability or execution limits unavailable' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_brand::text || p_role,31));
  insert into public.agent_configurations(brand_id,agent_role,enabled)
    values(p_brand,p_role,true) on conflict(brand_id,agent_role) do nothing;
  update public.agent_configurations set enabled=p_enabled,attempt_limit=p_attempts,timeout_seconds=p_seconds,revision=revision+1
  where brand_id=p_brand and agent_role=p_role and revision=p_revision returning revision into saved;
  if not found then raise exception 'Configuration changed. Refresh before saving.' using errcode='40001'; end if;
  insert into public.agent_events(brand_id,actor,event,details) values(p_brand,auth.uid(),'configuration_saved',
    jsonb_build_object('role',p_role,'revision',saved,'enabled',p_enabled,'attemptLimit',p_attempts,'timeout',p_seconds));
  for affected in select w.id from public.workflow_runs w where w.brand_id=p_brand and w.template_key is not null
    and w.state in ('queued','running')
    and exists(select 1 from public.agent_tasks t where t.workflow_id=w.id and t.task_spec->>'role'=p_role)
    order by w.id for update of w skip locked
  loop
    perform public.cfa_agent_reconcile(affected);
  end loop;
  return saved;
end $$;

create function public.cfa_agent_build(p_brand uuid,p_project uuid,p_id uuid,p_template text,p_objective text,p_budget numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); workflow public.workflow_runs%rowtype;
  steps jsonb:=public.cfa_agent_templates()->p_template; step jsonb; i integer:=0; dependency integer;
  cfg public.agent_configurations%rowtype; snapshot jsonb; plan_data jsonb; task_ids uuid[]:='{}'; task_id uuid;
  project_name text; research jsonb; seo jsonb; approvals jsonb;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Active brand writer required' using errcode='42501'; end if;
  if p_id is null or steps is null or coalesce(length(trim(p_objective)),0) not between 1 and 3000
    or p_budget is null or p_budget<0 or p_budget>1000000 or p_budget<>round(p_budget,6)
    then raise exception 'Invalid workflow request' using errcode='22023'; end if;
  select name into project_name from public.projects where id=p_project and brand_id=p_brand and archived_at is null;
  if not found then raise exception 'Active project required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_brand::text,32));
  select * into workflow from public.workflow_runs where id=p_id and brand_id=p_brand;
  if found then
    if workflow.initiated_by=actor and workflow.project_id=p_project and workflow.template_key=p_template and
       workflow.budget=p_budget and workflow.plan->>'objective'=trim(p_objective) then return p_id; end if;
    raise exception 'Workflow ID already used' using errcode='23505';
  end if;
  if (select count(*) from public.workflow_runs where brand_id=p_brand and template_key is not null
    and created_at>=now()-interval '1 hour')>=30 then raise exception 'Workflow creation rate limit' using errcode='54000'; end if;
  select coalesce(jsonb_agg(to_jsonb(r)),'[]') into research from
    (select id,version_no from public.research_briefs where project_id=p_project and brand_id=p_brand order by created_at desc,id limit 10) r;
  select coalesce(jsonb_agg(to_jsonb(s)),'[]') into seo from
    (select id,version_no from public.seo_packages where project_id=p_project and brand_id=p_brand order by version_no desc limit 10) s;
  select coalesce(jsonb_agg(jsonb_build_object('approvalId',candidate.id,'exportId',candidate.export_id,
    'checksum',candidate.file_checksum) order by candidate.created_at desc,candidate.id),'[]'::jsonb) into approvals
  from (select d.id,d.export_id,d.file_checksum,d.created_at from public.review_decisions d
    join public.exports e on e.id=d.export_id and e.brand_id=d.brand_id
    where d.brand_id=p_brand and e.project_id=p_project and d.decision='approved' and
      public.cfa_publishing_export(p_brand,d.id) is not null
    order by d.created_at desc,d.id limit 10) candidate;
  plan_data:=jsonb_build_object('version',1,'objective',trim(p_objective),'projectName',project_name,'projectId',p_project,
    'template',p_template,'budget',p_budget,'research',research,'seo',seo,'approvals',approvals,'steps','[]'::jsonb);
  insert into public.workflow_runs(id,brand_id,project_id,initiated_by,template_key,state,budget,plan)
    values(p_id,p_brand,p_project,actor,p_template,'awaiting_approval',p_budget,plan_data);
  for step in select value from jsonb_array_elements(steps) loop
    i:=i+1;
    insert into public.agent_configurations(brand_id,agent_role,enabled)
      values(p_brand,step->>0,public.cfa_agent_supported(step->>0)) on conflict(brand_id,agent_role) do nothing;
    select * into strict cfg from public.agent_configurations where brand_id=p_brand and agent_role=step->>0;
    snapshot:=jsonb_build_object('role',step->>0,'title',step->>1,'dependsOn',step->2,'definitionVersion',1,'promptVersion',1,
      'configRevision',cfg.revision,'attemptLimit',cfg.attempt_limit,'timeout',cfg.timeout_seconds,'maxCredits',0);
    plan_data:=jsonb_set(plan_data,'{steps}',(plan_data->'steps')||jsonb_build_array(snapshot));
    insert into public.agent_tasks(brand_id,workflow_id,agent_id,state,task_spec,ordinal)
      values(p_brand,p_id,cfg.id,case when public.cfa_agent_supported(step->>0) then 'pending' else 'blocked' end,snapshot,i) returning id into task_id;
    foreach dependency in array array(select value::integer from jsonb_array_elements_text(step->2)) loop
      if dependency<1 or dependency>=i then raise exception 'Invalid or cyclic dependency' using errcode='22023'; end if;
      insert into public.task_dependencies(brand_id,task_id,depends_on_task_id) values(p_brand,task_id,task_ids[dependency]);
    end loop;
    task_ids:=array_append(task_ids,task_id);
  end loop;
  update public.workflow_runs set plan=plan_data,plan_hash=encode(sha256(convert_to(plan_data::text,'UTF8')),'hex') where id=p_id;
  insert into public.agent_events(brand_id,workflow_id,actor,event) values(p_brand,p_id,actor,'plan_created');
  return p_id;
end $$;

create function public.cfa_agent_reconcile(p_workflow uuid)
returns void language plpgsql security definer set search_path='' as $$
declare wf public.workflow_runs%rowtype; next_state text;
begin
  select * into wf from public.workflow_runs where id=p_workflow for update;
  if wf.state not in ('queued','running','awaiting_configuration','awaiting_budget','failed') then return; end if;
  if exists(select 1 from public.agent_tasks where workflow_id=wf.id and state='running') then next_state:='running';
  elsif exists(select 1 from public.agent_tasks where workflow_id=wf.id and state='failed') then next_state:='failed';
  elsif not exists(select 1 from public.agent_tasks where workflow_id=wf.id and state<>'completed') then next_state:='completed';
  elsif exists(select 1 from public.agent_tasks t join public.agent_configurations c on c.id=t.agent_id and c.brand_id=t.brand_id
      where t.workflow_id=wf.id and t.state in ('pending','retry_scheduled','blocked') and c.enabled
      and public.cfa_agent_supported(t.task_spec->>'role') and t.task_spec->'maxCredits'='0'::jsonb
      and t.attempts<(t.task_spec->>'attemptLimit')::int and not exists(select 1 from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id
        where d.task_id=t.id and parent.state<>'completed')) then next_state:='queued';
  else next_state:='awaiting_configuration'; end if;
  if next_state<>wf.state then
    update public.workflow_runs set state=next_state,finished_at=case when next_state='completed' then now() end where id=wf.id;
    insert into public.agent_events(brand_id,workflow_id,event,details)
      values(wf.brand_id,wf.id,'workflow_state',jsonb_build_object('state',next_state));
  end if;
end $$;

create function public.cfa_agent_control(p_brand uuid,p_id uuid,p_action text,p_hash text default null)
returns text language plpgsql security definer set search_path='' as $$
declare wf public.workflow_runs%rowtype; actor uuid:=auth.uid(); next_state text;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Active brand writer required' using errcode='42501'; end if;
  select * into wf from public.workflow_runs where id=p_id and brand_id=p_brand and template_key is not null for update;
  if not found then raise exception 'Workflow unavailable' using errcode='22023'; end if;
  if wf.initiated_by is distinct from actor and public.cfa_creative_writer(p_brand,true) is null
    then raise exception 'Workflow owner or brand manager required' using errcode='42501'; end if;
  if p_action='start' and wf.state in ('awaiting_approval','paused','awaiting_configuration') then
    if p_hash is null or p_hash is distinct from wf.plan_hash then raise exception 'Review the exact plan first' using errcode='22023'; end if;
    if not exists(select 1 from public.projects where id=wf.project_id and brand_id=p_brand and archived_at is null)
      then raise exception 'Active project required' using errcode='22023'; end if;
    insert into public.workflow_checkpoints(brand_id,workflow_id,checkpoint_type,artifact_hash,approved_by,approved_at)
       values(p_brand,p_id,'plan_v1',wf.plan_hash,actor,now())
       on conflict(workflow_id,checkpoint_type) where checkpoint_type='plan_v1'
       do update set approved_by=actor,approved_at=now(),artifact_hash=excluded.artifact_hash;
    next_state:='queued';
  elsif p_action='pause' and wf.state in ('queued','running','awaiting_configuration','failed') then next_state:='paused';
  elsif p_action='revoke' and wf.state not in ('completed','cancelled') then
    update public.workflow_checkpoints set approved_at=null,approved_by=null where workflow_id=p_id and checkpoint_type='plan_v1';
    update public.agent_tasks set state='failed',safe_error='checkpoint_invalid',lease=null,lease_until=null
      where workflow_id=p_id and state='running';
    next_state:='awaiting_approval';
  elsif p_action='cancel' and wf.state not in ('completed','cancelled') then next_state:='cancelled';
    update public.agent_tasks set state='cancelled',lease=null,lease_until=null where workflow_id=p_id and state<>'completed';
  else raise exception 'Invalid workflow transition' using errcode='22023'; end if;
  update public.workflow_runs set state=next_state,started_at=case when p_action='start' then coalesce(started_at,now()) else started_at end,
    finished_at=case when next_state='cancelled' then now() end where id=p_id;
  insert into public.agent_events(brand_id,workflow_id,actor,event,details)
    values(p_brand,p_id,actor,p_action,jsonb_build_object('state',next_state,'planHash',wf.plan_hash));
  if next_state='queued' then perform public.cfa_agent_reconcile(p_id); end if;
  return (select state from public.workflow_runs where id=p_id);
end $$;

create function public.cfa_agent_has_checkpoint(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.workflow_runs w join public.workflow_checkpoints c on c.workflow_id=w.id and c.brand_id=w.brand_id
    join public.projects p on p.id=w.project_id and p.brand_id=w.brand_id and p.archived_at is null
    join public.brands b on b.id=w.brand_id and b.archived_at is null
    join public.brand_members bm on bm.brand_id=w.brand_id and bm.user_id=c.approved_by and bm.workspace_id=b.workspace_id
    join public.workspace_members wm on wm.workspace_id=b.workspace_id and wm.user_id=bm.user_id
    where w.id=p_id and c.checkpoint_type='plan_v1' and c.artifact_hash=w.plan_hash and c.approved_at is not null
      and bm.role in ('manager','creator'))
$$;

-- Resolve only approval references present in this exact authorized plan. Never return storage paths.
create function public.cfa_agent_eligible_exports(p_brand uuid,p_plan jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(reference order by position),'[]'::jsonb)
  from jsonb_array_elements(p_plan->'approvals') with ordinality as approved(reference,position)
  cross join lateral (select public.cfa_publishing_export(p_brand,(reference->>'approvalId')::uuid) as v) artifact
  where artifact.v->>'exportId'=reference->>'exportId' and artifact.v->>'checksum'=reference->>'checksum'
    and artifact.v->>'projectId'=p_plan->>'projectId'
$$;

create function public.cfa_agent_claim()
returns jsonb language plpgsql security definer set search_path='' as $$
declare wf public.workflow_runs%rowtype; task public.agent_tasks%rowtype; refs jsonb; token uuid:=gen_random_uuid();
begin
  if not pg_try_advisory_xact_lock(509321) then return null; end if;
  if (select count(*) from public.agent_tasks where ordinal is not null and state='running')>=8 then return null; end if;

  select w.* into wf from public.workflow_runs w
    where w.template_key is not null and w.state in ('queued','running')
      and (select count(*) from public.agent_tasks running where running.workflow_id=w.id and running.state='running')<2
      and exists(select 1 from public.agent_tasks t join public.agent_configurations c on c.id=t.agent_id and c.brand_id=t.brand_id
        where t.workflow_id=w.id and t.state in ('pending','retry_scheduled','blocked') and c.enabled
        and public.cfa_agent_supported(t.task_spec->>'role') and coalesce(t.retry_at,now())<=now()
        and t.attempts<(t.task_spec->>'attemptLimit')::int and t.task_spec->'maxCredits'='0'::jsonb
        and not exists(select 1 from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id
          where d.task_id=t.id and parent.state<>'completed'))
    order by w.started_at,w.id limit 1 for update of w skip locked;
  if not found then return null; end if;
  if not public.cfa_agent_has_checkpoint(wf.id) then
    update public.workflow_runs set state='awaiting_approval' where id=wf.id;
    insert into public.agent_events(brand_id,workflow_id,event) values(wf.brand_id,wf.id,'checkpoint_invalid');
    return null;
  end if;
  select t.* into task from public.agent_tasks t join public.agent_configurations c on c.id=t.agent_id and c.brand_id=t.brand_id
    where t.workflow_id=wf.id and t.state in ('pending','retry_scheduled','blocked') and c.enabled
    and public.cfa_agent_supported(t.task_spec->>'role') and coalesce(t.retry_at,now())<=now()
    and t.attempts<(t.task_spec->>'attemptLimit')::int and t.task_spec->'maxCredits'='0'::jsonb
    and not exists(select 1 from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id
      where d.task_id=t.id and parent.state<>'completed') order by t.ordinal limit 1 for update of t;
  if not found then
    perform public.cfa_agent_reconcile(wf.id);
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',parent.id,'hash',parent.artifact_hash) order by parent.ordinal),'[]') into refs
    from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id where d.task_id=task.id;
  update public.agent_tasks set state='running',attempts=attempts+1,lease=token,
    lease_until=now()+make_interval(secs=>(task.task_spec->>'timeout')::integer),safe_error=null where id=task.id;
  update public.workflow_runs set state='running' where id=wf.id;
  insert into public.agent_events(brand_id,workflow_id,task_id,event,details)
    values(wf.brand_id,wf.id,task.id,'claimed',jsonb_build_object('attempt',task.attempts+1));
  return jsonb_build_object('id',task.id,'workflowId',wf.id,'lease',token,'spec',task.task_spec,
    'plan',wf.plan-'steps'-'approvals','planHash',wf.plan_hash,'dependencies',refs);
end $$;

create function public.cfa_agent_valid_artifact(p_artifact jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(p_artifact) is distinct from 'object' or length(p_artifact::text)>12000
    or jsonb_typeof(p_artifact->'summary') is distinct from 'string'
    or length(trim(p_artifact->>'summary')) not between 1 and 3500
    or jsonb_typeof(p_artifact->'checklist') is distinct from 'array'
    or exists(select 1 from jsonb_object_keys(p_artifact) as k where k not in ('summary','checklist')) then return false; end if;
  return jsonb_array_length(p_artifact->'checklist') between 1 and 12 and not exists(
    select 1 from jsonb_array_elements(p_artifact->'checklist') x
    where jsonb_typeof(x)<>'string' or length(trim(x#>>'{}')) not between 1 and 400);
end $$;

create function public.cfa_agent_finish(p_id uuid,p_lease uuid,p_artifact jsonb,p_error text default null)
returns text language plpgsql security definer set search_path='' as $$
declare wf public.workflow_runs%rowtype; task public.agent_tasks%rowtype; next_state text;
  result jsonb; result_hash text; deps jsonb; approvals jsonb;
begin
  select w.* into wf from public.workflow_runs w join public.agent_tasks t on t.workflow_id=w.id and t.brand_id=w.brand_id
    where t.id=p_id and w.template_key is not null for update of w;
  select * into task from public.agent_tasks where id=p_id for update;
  if wf.id is null or p_lease is null or task.lease is distinct from p_lease or task.state<>'running'
     or task.lease_until<=clock_timestamp() then raise exception 'Task lease unavailable' using errcode='42501'; end if;
  if wf.state not in ('running','queued','paused') or not public.cfa_agent_has_checkpoint(wf.id) then
    next_state:='failed'; p_error:='checkpoint_invalid';
    if wf.state in ('running','queued') then update public.workflow_runs set state='awaiting_approval' where id=wf.id; end if;
  elsif not exists(select 1 from public.agent_configurations c where c.id=task.agent_id and c.brand_id=task.brand_id and c.enabled) then
    next_state:='failed'; p_error:='agent_disabled';
  elsif p_error is null and public.cfa_agent_valid_artifact(p_artifact) then
    next_state:='completed';
    select coalesce(jsonb_agg(jsonb_build_object('id',parent.id,'hash',parent.artifact_hash) order by parent.ordinal),'[]') into deps
      from public.task_dependencies d join public.agent_tasks parent on parent.id=d.depends_on_task_id where d.task_id=task.id;
    approvals:=case when task.task_spec->>'role'='publishing'
      then public.cfa_agent_eligible_exports(wf.brand_id,wf.plan) else '[]'::jsonb end;
    result:=jsonb_build_object('id',task.id,'version',1,'workflowId',wf.id,'planHash',wf.plan_hash,
      'definitionVersion',task.task_spec->'definitionVersion','promptVersion',task.task_spec->'promptVersion',
      'research',wf.plan->'research','seo',wf.plan->'seo','dependencies',deps,'eligibleApprovals',approvals,'data',p_artifact);
    result_hash:=encode(sha256(convert_to(result::text,'UTF8')),'hex');
  else
    next_state:='failed';
    p_error:=case when p_error in ('invalid_output','unsupported_agent','execution_failed') then p_error else 'invalid_output' end;
  end if;
  update public.agent_tasks set state=next_state,lease=null,lease_until=null,retry_at=null,safe_error=p_error,
    artifact=result,artifact_hash=result_hash,completed_at=case when next_state='completed' then now() end where id=task.id;
  insert into public.agent_events(brand_id,workflow_id,task_id,event,details)
    values(wf.brand_id,wf.id,task.id,next_state,jsonb_strip_nulls(jsonb_build_object('code',p_error,'artifactHash',result_hash)));
  perform public.cfa_agent_reconcile(wf.id);
  return next_state;
end $$;

create function public.cfa_agent_retry(p_brand uuid,p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare wf public.workflow_runs%rowtype; task public.agent_tasks%rowtype; actor uuid:=auth.uid();
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Active brand writer required' using errcode='42501'; end if;
  select w.* into wf from public.workflow_runs w join public.agent_tasks t on t.workflow_id=w.id and t.brand_id=w.brand_id
     where t.id=p_id and w.brand_id=p_brand and w.template_key is not null for update of w;
  if wf.id is null or (actor is distinct from wf.initiated_by and public.cfa_creative_writer(p_brand,true) is null)
    then raise exception 'Workflow owner or brand manager required' using errcode='42501'; end if;
  select * into task from public.agent_tasks where id=p_id for update;
  if wf.state not in ('failed','running','queued','awaiting_configuration') or task.state<>'failed'
    or task.attempts>=(task.task_spec->>'attemptLimit')::int or not public.cfa_agent_has_checkpoint(wf.id)
    then raise exception 'Task cannot be retried' using errcode='22023'; end if;
  update public.agent_tasks set state='retry_scheduled',retry_at=now()+make_interval(secs=>task.attempts*5) where id=p_id;
  insert into public.agent_events(brand_id,workflow_id,task_id,actor,event) values(p_brand,wf.id,p_id,actor,'retry_scheduled');
  perform public.cfa_agent_reconcile(wf.id);
end $$;

create function public.cfa_agent_recover()
returns integer language plpgsql security definer set search_path='' as $$
declare wf public.workflow_runs%rowtype; task public.agent_tasks%rowtype; recovered integer:=0; next_state text;
begin
  for wf in select w.* from public.workflow_runs w where w.template_key is not null and exists(
    select 1 from public.agent_tasks t where t.workflow_id=w.id and t.state='running' and t.lease_until<=now()
  ) order by w.id limit 20 for update of w skip locked loop
    for task in select t.* from public.agent_tasks t where t.workflow_id=wf.id and t.state='running' and t.lease_until<=now()
      for update loop
      next_state:=case when task.attempts<(task.task_spec->>'attemptLimit')::int then 'retry_scheduled' else 'failed' end;
      update public.agent_tasks set state=next_state,lease=null,lease_until=null,
        retry_at=case when next_state='retry_scheduled' then now()+make_interval(secs=>task.attempts*5) end,
        safe_error='lease_expired' where id=task.id;
      insert into public.agent_events(brand_id,workflow_id,task_id,event,details)
        values(wf.brand_id,wf.id,task.id,'lease_expired',jsonb_build_object('state',next_state));
      recovered:=recovered+1;
    end loop;
    perform public.cfa_agent_reconcile(wf.id);
  end loop;
  return recovered;
end $$;

revoke all on function public.cfa_agent_supported(text),public.cfa_agent_reconcile(uuid),public.cfa_agent_has_checkpoint(uuid),
  public.cfa_agent_eligible_exports(uuid,jsonb),public.cfa_agent_valid_artifact(jsonb),public.cfa_agent_templates(),
  public.cfa_configure_agent(uuid,text,boolean,integer,integer,integer),public.cfa_agent_build(uuid,uuid,uuid,text,text,numeric),
  public.cfa_agent_control(uuid,uuid,text,text),public.cfa_agent_retry(uuid,uuid),public.cfa_agent_claim(),
  public.cfa_agent_finish(uuid,uuid,jsonb,text),public.cfa_agent_recover() from public,anon,authenticated,service_role;
grant execute on function public.cfa_agent_templates(),public.cfa_configure_agent(uuid,text,boolean,integer,integer,integer),
  public.cfa_agent_build(uuid,uuid,uuid,text,text,numeric),public.cfa_agent_control(uuid,uuid,text,text),public.cfa_agent_retry(uuid,uuid)
  to authenticated;
grant execute on function public.cfa_agent_claim(),public.cfa_agent_finish(uuid,uuid,jsonb,text),public.cfa_agent_recover() to service_role;

commit;
