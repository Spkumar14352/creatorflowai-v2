begin;

create table if not exists public.platform_admins (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('super_admin','operations','billing','technical','support','release','auditor')),
  unique (user_id,role)
);
alter table public.platform_admins drop constraint platform_admins_role_check;
alter table public.platform_admins
 add constraint platform_admins_role_check check(role in ('super_admin','operations','billing','technical','support','release','auditor','moderator')),
 add column active boolean not null default false, add column reason text check(length(trim(reason)) between 8 and 500),
 add column updated_at timestamptz not null default now();
create unique index platform_one_active_role on public.platform_admins(user_id) where active;

create table if not exists public.admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  reason text,
  outcome text not null,
  redacted_details jsonb not null default '{}'::jsonb
);
alter table public.admin_audit_events add column role text, add column correlation uuid,
 add column previous jsonb, add column updated jsonb;
create table if not exists public.feature_flags (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  flag_key text not null,
  environment text not null check (environment in ('preview','production')),
  scope_key text not null default 'global',
  enabled boolean not null default false,
  configuration jsonb not null default '{}'::jsonb,
  unique (flag_key,environment,scope_key)
);
insert into public.feature_flags(flag_key,environment,scope_key,enabled)
 values('phase6c_support_intake','preview','global',true) on conflict(flag_key,environment,scope_key) do nothing;
create function public.cfa_platform_support_intake()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled from public.feature_flags where flag_key='phase6c_support_intake' and environment='preview' and scope_key='global'),false)
$$;
revoke all on function public.cfa_platform_support_intake() from public,anon,authenticated,service_role;

create table public.platform_config(
 id boolean primary key default true check(id),
 revision integer not null default 1, backlog_threshold integer not null default 20 check(backlog_threshold between 1 and 100000),
 support_contact text
);
insert into public.platform_config default values;

create table public.platform_credit_requests(
 id uuid primary key, workspace_id uuid not null references public.workspaces(id), amount numeric(20,6) not null check(amount<>0 and abs(amount)<=100000),
 requested_by uuid not null references auth.users(id), approved_by uuid references auth.users(id),
 reason text not null, status text not null default 'pending' check(status in ('pending','applied')),
 created_at timestamptz not null default now(), applied_at timestamptz,
 check(approved_by is null or approved_by<>requested_by)
);
create table public.platform_worker_registry(
 id uuid primary key default gen_random_uuid(), name text not null,
 category text not null check(category in ('scene','render','assistant','publishing','agents','analytics','billing','operations')),
 token_hash text not null check(token_hash ~ '^[a-f0-9]{64}$'),
 continuous boolean not null default false, stale_minutes int not null default 15 check(stale_minutes between 2 and 1440),
 enabled boolean not null default true, heartbeat_at timestamptz, last_success timestamptz, last_failure timestamptz, runtime text
);
create table public.platform_alerts(
 id uuid primary key default gen_random_uuid(), source text not null unique, category text not null, severity text not null,
 state text not null default 'open' check(state in ('open','acknowledged','resolved')),
 first_seen timestamptz not null default now(), last_seen timestamptz not null default now(),
 assigned_to uuid references auth.users(id), notes text
);
create table public.platform_incidents(
 id uuid primary key default gen_random_uuid(), alert_id uuid not null unique references public.platform_alerts(id),
 title text not null, severity text not null, state text not null default 'detected' check(state in ('detected','investigating','identified','mitigating','monitoring','resolved')),
 assigned_to uuid references auth.users(id), revision int not null default 1,
 notes text, root_cause text, prevention text, created_at timestamptz not null default now(), resolved_at timestamptz
);
create table public.platform_requests(
 id uuid primary key, kind text not null check(kind in ('payment_reconciliation','job_review','account_restriction','account_restoration','rate_proposal')),
 target uuid not null, requested_by uuid not null references auth.users(id), reason text not null, details jsonb not null default '{}',
 state text not null default 'requested', created_at timestamptz not null default now()
);
create table public.platform_privacy_reviews(
 request_id uuid primary key references public.settings_data_requests(id),
 reviewer uuid not null references auth.users(id), notes text not null, updated_at timestamptz not null default now()
);
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id),
  opened_by uuid references auth.users(id) on delete set null,
  subject text not null,
  status text not null default 'open',
  priority text not null default 'normal'
);
alter table public.support_tickets add column project_id uuid references public.projects(id),
 add column category text not null default 'other',
 add column assignee uuid references auth.users(id), add column revision integer not null default 1,
 add column updated_at timestamptz not null default now();
create index support_tickets_owner on public.support_tickets(opened_by,workspace_id,created_at desc);
create table public.support_messages(
 id uuid primary key, ticket_id uuid not null references public.support_tickets(id), actor uuid not null references auth.users(id),
 body text not null, internal boolean not null default false, created_at timestamptz not null default now()
);
create index support_messages_ticket on public.support_messages(ticket_id,created_at);
do $$
declare t text;
begin
 foreach t in array array['platform_admins','admin_audit_events','feature_flags','platform_config','platform_credit_requests','platform_worker_registry',
 'platform_alerts','platform_incidents','platform_requests','platform_privacy_reviews','support_tickets','support_messages'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create function public.cfa_platform_role()
returns text language sql stable security definer set search_path='' as $$
 select case role when 'super_admin' then 'super' when 'billing' then 'finance' else role end from public.platform_admins where user_id=auth.uid() and active and role not in ('technical','release')
  and coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'aal'='aal2'
$$;
create function public.cfa_platform_recent_mfa()
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from jsonb_array_elements(case when jsonb_typeof(claims->'amr')='array' then claims->'amr' else '[]'::jsonb end) a
  where a->>'method' in ('totp','mfa/totp','phone','mfa/phone','webauthn','mfa/webauthn') and
    case when a->>'timestamp' ~ '^[0-9]{1,12}$' then (a->>'timestamp')::numeric between extract(epoch from now())-900 and extract(epoch from now())+10 else false end)
 from (select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb as claims) j
$$;
create function public.cfa_platform_allowed(p_module text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(case public.cfa_platform_role()
  when 'super' then true
  when 'operations' then p_module in ('overview','providers','models','jobs','publishing','analytics','workers','storage','agents','incidents','workspaces')
  when 'finance' then p_module in ('overview','billing','credits','catalog','workspaces')
  when 'support' then p_module in ('overview','customers','workspaces','support','privacy')
  when 'moderator' then p_module in ('overview','publishing')
  when 'auditor' then p_module in ('overview','audit')
 end,false)
$$;
create function public.cfa_platform_access()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('role',public.cfa_platform_role(),'recent',public.cfa_platform_recent_mfa(),
 'modules',coalesce((select jsonb_agg(page) from unnest(array['overview','customers','workspaces','billing','credits','catalog','providers','models','jobs',
 'publishing','analytics','workers','storage','agents','support','incidents','privacy','feature-flags','security','audit','settings']) page
 where public.cfa_platform_allowed(page)),'[]'))
$$;

create function public.cfa_platform_admin_audit()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(601270);
 if tg_op<>'DELETE' and new.active and (coalesce(length(trim(new.reason)),0)<8 or not exists(select 1 from auth.users where id=new.user_id and email_confirmed_at is not null))
   then raise exception 'Verified Auth user required' using errcode='22023'; end if;
 if tg_op='UPDATE' and new.user_id is distinct from old.user_id then raise exception 'Administrator identity is immutable' using errcode='22023'; end if;
 if tg_op='UPDATE' and old.role='super_admin' and old.active and (new.role<>'super_admin' or not new.active) and not exists(
   select 1 from public.platform_admins where role='super_admin' and active and user_id<>old.user_id)
   then raise exception 'The last active Super Admin must remain' using errcode='22023'; end if;
 if tg_op='DELETE' then raise exception 'Revoke assignments instead of deleting them' using errcode='22023'; end if;
 new.updated_at:=now();
 insert into public.admin_audit_events(actor_id,role,action,target_type,target_id,reason,outcome,correlation,previous,updated)
 values(auth.uid(),'operator','administrator_assignment','admin',new.user_id::text,coalesce(new.reason,'Operator changed an inactive assignment'),'recorded',gen_random_uuid(),
  case when tg_op='UPDATE' then jsonb_build_object('role',old.role,'active',old.active) end,
  jsonb_build_object('role',new.role,'active',new.active));
 return new;
end $$;
create trigger platform_admin_audit before insert or update or delete on public.platform_admins for each row execute function public.cfa_platform_admin_audit();

create function public.cfa_platform_log(p_action text,p_target text,p_reason text,p_before jsonb default null,p_after jsonb default null,p_id uuid default null)
returns void language sql security definer set search_path='' as $$
 insert into public.admin_audit_events(actor_id,role,action,target_type,target_id,reason,previous,updated,correlation,outcome)
 values(auth.uid(),public.cfa_platform_role(),p_action,'platform',p_target,p_reason,p_before,p_after,coalesce(p_id,gen_random_uuid()),'recorded')
$$;

create function public.cfa_platform_list(p_module text,p_query text default null,p_state text default null,p_scope uuid default null,p_days integer default null,p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
  if not public.cfa_platform_allowed(case p_module when 'alerts' then 'incidents' when 'credit-requests' then 'credits' when 'requests' then 'overview' else p_module end) then raise exception 'Platform access denied' using errcode='42501'; end if;
  if coalesce(length(p_query),0)>100 or p_offset is null or p_offset not between 0 and 10000 or (p_days is not null and p_days not between 1 and 90) then raise exception 'Invalid search' using errcode='22023'; end if;
  case p_module
    when 'customers' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (u.id)::text as ref,(u.created_at)::timestamptz as stamp,(case when u.banned_until>now() then 'restricted' else 'registered' end)::text as state,(null)::uuid as scope,
          jsonb_build_object('Name',p.display_name,'Registered',u.created_at,'Workspaces',(select count(*) from public.workspace_members m where m.user_id=u.id),'Brand memberships',(select count(*) from public.brand_members m where m.user_id=u.id)) as data from auth.users u left join public.profiles p on p.user_id=u.id) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'workspaces' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (w.id)::text as ref,(w.created_at)::timestamptz as stamp,('registered')::text as state,(w.id)::uuid as scope,
          jsonb_build_object('Name',w.name,'Owner',w.created_by,'Members',(select count(*) from public.workspace_members m where m.workspace_id=w.id),'Brands',(select count(*) from public.brands b where b.workspace_id=w.id),'Projects',(select count(*) from public.projects p join public.brands b on b.id=p.brand_id where b.workspace_id=w.id)) as data from public.workspaces w) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'billing' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (o.id)::text as ref,(o.created_at)::timestamptz as stamp,(o.state)::text as state,(o.workspace_id)::uuid as scope,
          jsonb_build_object('Environment',o.mode,'Provider order',o.provider_order_id,'Provider payment',o.provider_payment_id,'Paise',o.amount_minor,'Currency',o.currency,'Verified',o.verified_at,'Issue',o.issue,'Catalog version',o.catalog_id,'Refunded paise',(select coalesce(sum(amount_minor),0) from public.billing_refunds where order_id=o.id)) as data from public.billing_orders o) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'credits' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (a.id)::text as ref,(a.created_at)::timestamptz as stamp,('recorded')::text as state,(a.workspace_id)::uuid as scope,
          jsonb_build_object('Available',(select coalesce(sum(available_delta),0) from public.credit_ledger where account_id=a.id),'Reserved',(select coalesce(sum(reserved_delta),0) from public.credit_ledger where account_id=a.id),'Purchased',(select coalesce(sum(available_delta),0) from public.credit_ledger where account_id=a.id and event_type='purchase'),'Consumed',(select coalesce(-sum(available_delta+reserved_delta),0) from public.credit_ledger where account_id=a.id and event_type='settle')) as data from public.credit_accounts a) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'catalog' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (c.id)::text as ref,(c.effective_at)::timestamptz as stamp,(c.state)::text as state,(null)::uuid as scope,
          jsonb_build_object('Key',c.product_key,'Product',c.name,'Type',c.kind,'Cycle',c.cycle,'Version',c.version,'Paise',c.amount_minor,'Tax paise',c.tax_minor,'Currency',c.currency,'Credits',c.credits) as data from public.billing_catalog c) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'providers' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (m.provider)::text as ref,(max(m.verified_at))::timestamptz as stamp,('catalog only')::text as state,(null)::uuid as scope,
          jsonb_build_object('Provider',m.provider,'Registered models',count(*),'Enabled models',count(*) filter (where m.enabled),'Capabilities',string_agg(distinct m.capability,', '),'Credential status','Unavailable here','BYOK and local execution','Disabled') as data from public.provider_models m group by m.provider) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'models' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (coalesce(p.id,m.id))::text as ref,(m.created_at)::timestamptz as stamp,(case when m.enabled then 'catalog enabled' else 'disabled' end)::text as state,(null)::uuid as scope,
          jsonb_build_object('Model ID',m.id,'Provider',m.provider,'Model',m.model_key,'Capability',m.capability,'Verified',m.verified_at,'Rate',p.rate,'Unit',p.unit,'Valid from',p.valid_from,'Valid until',p.valid_until) as data from public.provider_models m left join public.pricing_rates p on p.model_id=m.id) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'jobs' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (j.id)::text as ref,(j.created_at)::timestamptz as stamp,(j.status)::text as state,(b.workspace_id)::uuid as scope,
          jsonb_build_object('Brand',j.brand_id,'Project',j.project_id,'Capability',j.job_type,'Provider',r.provider,'Model',r.provider_model,'Progress',j.progress,'Reserved credits',r.credits,'Settled credits',r.actual_credits,'Reservation closed',r.closed_at,'Retry cleared',r.retry_safe,'Attempts',attempt.attempt_no,'Last claim',attempt.created_at,
            'Attempt finished',attempt.finished_at,'Failure',attempt.safe_error_code) as data from public.generation_jobs j join public.brands b on b.id=j.brand_id left join public.production_reservations r on r.job_id=j.id
          left join lateral (select n.created_at,n.finished_at,n.safe_error_code,n.attempt_no from public.job_attempts n
             where n.job_id=j.id and n.brand_id=j.brand_id order by n.attempt_no desc limit 1) attempt on true) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'publishing' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (j.id)::text as ref,(j.created_at)::timestamptz as stamp,(j.status)::text as state,(b.workspace_id)::uuid as scope,
          jsonb_build_object('Brand',j.brand_id,'Platform',a.platform,'Account',j.social_account_id,'Approval',j.approval_id,'Export',j.export_id,'Scheduled',j.scheduled_at,'External post',j.external_post_id,'Confirmed',j.platform_confirmed_at,'Failure',j.failure_code) as data from public.publishing_jobs j join public.brands b on b.id=j.brand_id left join public.social_accounts a on a.id=j.social_account_id) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'analytics' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (j.id)::text as ref,(j.created_at)::timestamptz as stamp,(j.state)::text as state,(j.brand_id)::uuid as scope,
          jsonb_build_object('Scope','Brand','Account',j.account_id,'Attempts',j.attempts,'Last update',j.updated_at,'Successful reports',j.successful,'Failure',j.error_code) as data from public.analytics_sync_jobs j) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'workers' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (w.id)::text as ref,(w.heartbeat_at)::timestamptz as stamp,(case when not w.enabled then 'maintenance' when w.heartbeat_at is null then 'unknown' when w.continuous and w.heartbeat_at<now()-make_interval(mins=>w.stale_minutes) then 'stale' when w.last_failure is not null and (w.last_success is null or w.last_failure>w.last_success) then 'degraded' else 'observed' end)::text as state,(null)::uuid as scope,
          jsonb_build_object('Name',w.name,'Category',w.category,'Continuous',w.continuous,'Runtime',w.runtime,'Last success',w.last_success,'Last failure',w.last_failure) as data from public.platform_worker_registry w) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'storage' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (b.workspace_id)::text as ref,(max(v.verified_at))::timestamptz as stamp,('recorded')::text as state,(b.workspace_id)::uuid as scope,
          jsonb_build_object('Verified versions',count(*),'Recorded bytes',sum(v.size_bytes),'Generated bytes',sum(v.size_bytes) filter (where exists(select 1 from public.generation_jobs j where j.brand_id=v.brand_id and j.output_version_id=v.id))) as data from public.asset_versions v join public.brands b on b.id=v.brand_id where v.verified_at is not null group by b.workspace_id) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'agents' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (w.id)::text as ref,(w.created_at)::timestamptz as stamp,(w.state)::text as state,(b.workspace_id)::uuid as scope,
          jsonb_build_object('Brand',w.brand_id,'Template',w.template_key,'Started',w.started_at,'Finished',w.finished_at) as data from public.workflow_runs w join public.brands b on b.id=w.brand_id) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'support' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (t.id)::text as ref,(t.updated_at)::timestamptz as stamp,(t.status)::text as state,(t.workspace_id)::uuid as scope,
          jsonb_build_object('Subject',t.subject,'Category',t.category,'Priority',t.priority,'Assignee',t.assignee,'Revision',t.revision) as data from public.support_tickets t) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'incidents' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (i.id)::text as ref,(i.created_at)::timestamptz as stamp,(i.state)::text as state,(null)::uuid as scope,
          jsonb_build_object('Title',i.title,'Alert',i.alert_id,'Severity',i.severity,'Operator',i.assigned_to,'Resolved',i.resolved_at,'Revision',i.revision,'Notes',i.notes,'Root cause',i.root_cause,'Prevention',i.prevention) as data from public.platform_incidents i) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'alerts' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (a.id)::text as ref,(a.last_seen)::timestamptz as stamp,(a.state)::text as state,(null)::uuid as scope,
          jsonb_build_object('Source',a.source,'Category',a.category,'Severity',a.severity,'First detected',a.first_seen,'Operator',a.assigned_to,'Notes',a.notes) as data from public.platform_alerts a) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'privacy' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (p.id)::text as ref,(p.created_at)::timestamptz as stamp,(p.state)::text as state,(p.workspace_id)::uuid as scope,
          jsonb_build_object('Type',p.kind,'Requester',p.user_id,'Reviewer',r.reviewer,'Notes',r.notes) as data from public.settings_data_requests p left join public.platform_privacy_reviews r on r.request_id=p.id) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'audit' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (coalesce(a.correlation,a.id))::text as ref,(a.created_at)::timestamptz as stamp,(a.action)::text as state,(null)::uuid as scope,
          jsonb_build_object('Actor',a.actor_id,'Role',a.role,'Target',a.target_id,'Reason',a.reason,'Previous',a.previous,'Updated',a.updated) as data from public.admin_audit_events a where a.correlation is not null) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'security' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (a.user_id)::text as ref,(a.updated_at)::timestamptz as stamp,(case when a.active then 'active' else 'revoked' end)::text as state,(null)::uuid as scope,
          jsonb_build_object('Role',a.role,'Reason',a.reason) as data from public.platform_admins a) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'feature-flags' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select ('support-intake')::text as ref,(null)::timestamptz as stamp,(case when public.cfa_platform_support_intake() then 'enabled' else 'disabled' end)::text as state,(null)::uuid as scope,
          jsonb_build_object('Description','Allows new support tickets','Enforced',true,'Revision',f.revision) as data from public.platform_config f) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'settings' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select ('configuration')::text as ref,(null)::timestamptz as stamp,('configured')::text as state,(null)::uuid as scope,
          jsonb_build_object('Backlog threshold',f.backlog_threshold,'Support contact',f.support_contact,'Revision',f.revision) as data from public.platform_config f) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'credit-requests' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (r.id)::text as ref,(r.created_at)::timestamptz as stamp,(r.status)::text as state,(r.workspace_id)::uuid as scope,
          jsonb_build_object('Amount',r.amount,'Requester',r.requested_by,'Approver',r.approved_by,'Reason',r.reason,'Applied',r.applied_at) as data from public.platform_credit_requests r) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    when 'requests' then
      select coalesce(jsonb_agg(to_jsonb(item) order by stamp desc nulls last,ref),'[]') into rows from (
        select * from (select (r.id)::text as ref,(r.created_at)::timestamptz as stamp,(r.state)::text as state,(null)::uuid as scope,
          jsonb_build_object('Type',r.kind,'Target',r.target,'Requester',r.requested_by,'Reason',r.reason,'Details',r.details) as data from public.platform_requests r
          where public.cfa_platform_allowed(case r.kind when 'payment_reconciliation' then 'billing' when 'job_review' then 'jobs'
                  when 'rate_proposal' then 'models' else 'customers' end) or public.cfa_platform_allowed('audit')) result
        where (p_state is null or state=p_state) and (p_scope is null or scope=p_scope)
          and (p_days is null or stamp>=now()-make_interval(days=>p_days))
          and (p_query is null or strpos(lower(ref||' '||data::text),lower(p_query))>0)
        order by stamp desc nulls last,ref limit 25 offset p_offset
      ) item;
    else raise exception 'Unsupported module' using errcode='22023';
  end case;
  return rows;
end $$;

create function public.cfa_platform_overview(p_days integer default 28)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:='{}'; after timestamptz;
begin
 if not public.cfa_platform_allowed('overview') then raise exception 'Platform access denied' using errcode='42501'; end if;
 if p_days is null or p_days not between 1 and 90 then raise exception 'Choose a reporting period' using errcode='22023'; end if;
 after:=now()-make_interval(days=>p_days);
 if public.cfa_platform_allowed('customers') then
  result:=result||jsonb_build_object('Registered users',(select count(*) from auth.users),
    'New registrations',(select count(*) from auth.users where created_at>=after),
    'Restricted accounts',(select count(*) from auth.users where banned_until>now()));
 end if;
 if public.cfa_platform_allowed('workspaces') then result:=result||jsonb_build_object('Workspaces',(select count(*) from public.workspaces),
  'Brands',(select count(*) from public.brands),'Projects',(select count(*) from public.projects)); end if;
 if public.cfa_platform_allowed('billing') then result:=result||jsonb_build_object(
  'Verified test captures',(select count(*) from public.billing_orders where verified_at>=after and mode='test'),
  'Failed test orders',(select count(*) from public.billing_orders where state='payment_failed' and created_at>=after),
  'Orders needing review',(select count(*) from public.billing_orders where state in ('refund_review','reconciliation_required')),
  'Recorded test refunds',(select count(*) from public.billing_refunds where recorded_at>=after),
  'Credits purchased',(select coalesce(sum(available_delta),0) from public.credit_ledger where event_type='purchase' and created_at>=after),
  'Credits consumed',(select coalesce(-sum(available_delta+reserved_delta),0) from public.credit_ledger where event_type='settle' and created_at>=after),
  'Credits currently reserved',(select coalesce(sum(reserved_delta),0) from public.credit_ledger)); end if;
 if public.cfa_platform_allowed('jobs') then result:=result||jsonb_build_object(
  'Production jobs',(select count(*) from public.generation_jobs where created_at>=after),
  'Completed jobs',(select count(*) from public.generation_jobs where status='completed' and created_at>=after),
  'Failed jobs',(select count(*) from public.generation_jobs where status='failed' and created_at>=after),
  'Queue backlog',(select count(*) from public.generation_jobs where status='queued'),
  'Rendering jobs',(select count(*) from public.generation_jobs where status='rendering'),
  'Publishing jobs',(select count(*) from public.publishing_jobs where created_at>=after),
  'Agent workflows',(select count(*) from public.workflow_runs where created_at>=after),
  'Recorded verified bytes',(select sum(size_bytes) from public.asset_versions where verified_at is not null),
  'Registered workers',(select count(*) from public.platform_worker_registry),
  'Observed workers',(select count(*) from public.platform_worker_registry where enabled and heartbeat_at is not null),
  'Open alerts',(select count(*) from public.platform_alerts where state<>'resolved'),
  'Open incidents',(select count(*) from public.platform_incidents where state<>'resolved')); end if;
 if public.cfa_platform_allowed('support') then result:=result||jsonb_build_object('Pending support tickets',
  (select count(*) from public.support_tickets where status not in ('resolved','closed'))); end if;
 return result;
end $$;

create function public.cfa_platform_action(p_action text,p_target uuid,p_id uuid,p_reason text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare module text; actor uuid:=auth.uid(); adjustment public.platform_credit_requests%rowtype; wallet uuid; amount numeric;
  balance numeric; revision int; basis public.billing_catalog%rowtype; request_kind text; prior jsonb; result jsonb;
begin
 module:=case p_action
  when 'credit_request' then 'credits' when 'credit_approve' then 'credits'
  when 'catalog_revision' then 'catalog' when 'payment_review' then 'billing' when 'job_review' then 'jobs'
  when 'rate_proposal' then 'models' when 'model_pause' then 'models' when 'account_restriction' then 'customers' when 'account_restoration' then 'customers'
  when 'workspace_investigation' then 'workspaces'
  when 'alert_update' then 'incidents' when 'incident_create' then 'incidents' when 'incident_update' then 'incidents'
  when 'privacy_review' then 'privacy' when 'configuration' then 'settings' end;
 if module is null or not public.cfa_platform_allowed(module) or not public.cfa_platform_recent_mfa() then
  raise exception 'Platform permission and recent MFA required' using errcode='42501'; end if;
 if p_id is null or coalesce(length(trim(p_reason)),0) not between 8 and 500 or jsonb_typeof(p_data) is distinct from 'object'
   or length(p_data::text)>8000 then raise exception 'Invalid administrative request' using errcode='22023'; end if;
 -- One audit correlation per action, including retries after an unknown browser response.
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,611));
 if exists(select 1 from public.admin_audit_events where correlation=p_id) then
  raise exception 'This request was already recorded. Refresh before retrying.' using errcode='23505'; end if;
 if p_action='credit_request' then
  if coalesce(p_data->>'amount','') !~ '^-?[0-9]{1,6}(\.[0-9]{1,6})?$'
    or not exists(select 1 from public.credit_accounts where workspace_id=p_target) then
   raise exception 'Valid credit amount and workspace wallet required' using errcode='22023'; end if;
  amount:=(p_data->>'amount')::numeric;
  insert into public.platform_credit_requests(id,workspace_id,amount,requested_by,reason)
  values(p_id,p_target,amount,actor,trim(p_reason));
  result:=jsonb_build_object('state','pending approval','id',p_id,'amount',amount);
 elsif p_action='credit_approve' then
  select * into adjustment from public.platform_credit_requests where id=p_target for update;
  if not found or adjustment.status<>'pending' or adjustment.requested_by=actor then
   raise exception 'A different finance administrator must approve a pending adjustment' using errcode='42501'; end if;
  select id into strict wallet from public.credit_accounts where workspace_id=adjustment.workspace_id for update;
  select coalesce(sum(available_delta),0) into balance from public.credit_ledger where account_id=wallet;
  if balance+adjustment.amount<0 then raise exception 'Insufficient available credits; reservations remain protected' using errcode='22023'; end if;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id,reason)
    values(wallet,'adjust',adjustment.amount,0,'admin:credit:'||adjustment.id,adjustment.id::text,adjustment.reason);
  update public.platform_credit_requests set status='applied',approved_by=actor,applied_at=now() where id=p_target;
  prior:=jsonb_build_object('state','pending');
  result:=jsonb_build_object('state','applied','amount',adjustment.amount,'workspace',adjustment.workspace_id);
 elsif p_action='catalog_revision' then
  if p_target is not null then
    select * into basis from public.billing_catalog where id=p_target;
    if not found then raise exception 'Catalog record unavailable' using errcode='22023'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(basis.product_key,p_data->>'key','')||coalesce(basis.cycle,p_data->>'cycle',''),612));
  select coalesce(max(version),0) into revision from public.billing_catalog where product_key=coalesce(basis.product_key,p_data->>'key')
    and cycle=coalesce(basis.cycle,p_data->>'cycle');
  if (p_target is not null and revision<>basis.version) or (p_target is null and revision<>0) then
   raise exception 'Catalog revision changed' using errcode='40001'; end if;
  insert into public.billing_catalog(id,product_key,kind,cycle,version,name,description,amount_minor,tax_minor,credits,effective_at,state,entitlements)
  values(p_id,coalesce(basis.product_key,p_data->>'key'),coalesce(basis.kind,p_data->>'kind'),coalesce(basis.cycle,p_data->>'cycle'),
    revision+1,coalesce(nullif(trim(p_data->>'name'),''),basis.name),coalesce(p_data->>'description',basis.description,''),
    coalesce((p_data->>'amount')::int,basis.amount_minor),coalesce((p_data->>'tax')::int,basis.tax_minor),
    coalesce((p_data->>'credits')::numeric,basis.credits,0),coalesce((p_data->>'effective')::timestamptz,now()),
    p_data->>'state',coalesce(basis.entitlements,'{}'::jsonb));
  prior:=jsonb_build_object('version',revision);
  result:=jsonb_build_object('id',p_id,'version',revision+1,'state',p_data->>'state');
 elsif p_action='model_pause' then
  select jsonb_build_object('enabled',enabled) into prior from public.provider_models where id=p_target for update;
  if prior is null then raise exception 'Catalog model unavailable' using errcode='22023'; end if;
  update public.provider_models set enabled=false where id=p_target;
  result:=jsonb_build_object('enabled',false);
 elsif p_action='configuration' then
  select to_jsonb(f)||jsonb_build_object('support',public.cfa_platform_support_intake()) into prior from public.platform_config f where id for update;
  if (p_data->>'revision')::int is distinct from (prior->>'revision')::int or
    (p_data ? 'support' and jsonb_typeof(p_data->'support')<>'boolean') or length(coalesce(p_data->>'contact',''))>254
    then raise exception 'Configuration revision or input invalid' using errcode='40001'; end if;
  if p_data?'support' then update public.feature_flags set enabled=(p_data->>'support')::boolean
    where flag_key='phase6c_support_intake' and environment='preview' and scope_key='global'; end if;
  update public.platform_config f set revision=f.revision+1,
   backlog_threshold=coalesce((p_data->>'backlog')::int,f.backlog_threshold),
   support_contact=case when p_data?'contact' then nullif(trim(p_data->>'contact'),'') else f.support_contact end
   where id returning to_jsonb(f)||jsonb_build_object('support',public.cfa_platform_support_intake()) into result;
 elsif p_action='privacy_review' then
  select jsonb_build_object('state',state) into prior from public.settings_data_requests where id=p_target for update;
  if prior is null or prior->>'state'='closed' or coalesce(p_data->>'state','') not in ('reviewing','closed') then
   raise exception 'Privacy request state unavailable' using errcode='22023'; end if;
  update public.settings_data_requests set state=p_data->>'state' where id=p_target;
  insert into public.platform_privacy_reviews(request_id,reviewer,notes) values(p_target,actor,trim(p_reason))
    on conflict(request_id) do update set reviewer=excluded.reviewer,notes=excluded.notes,updated_at=now();
  result:=jsonb_build_object('state',p_data->>'state','execution','manual review only');
 elsif p_action='workspace_investigation' then
  select jsonb_build_object('name',w.name,'created',w.created_at,'members',(select count(*) from public.workspace_members where workspace_id=w.id),
    'brands',(select count(*) from public.brands where workspace_id=w.id),
    'jobs',(select count(*) from public.generation_jobs j join public.brands b on b.id=j.brand_id where b.workspace_id=w.id))
  into result from public.workspaces w where w.id=p_target;
  if result is null then raise exception 'Workspace unavailable' using errcode='22023'; end if;
 elsif p_action='alert_update' then
  select jsonb_build_object('state',state) into prior from public.platform_alerts where id=p_target for update;
  if prior is null or coalesce(p_data->>'state','') not in ('acknowledged','resolved') or prior->>'state'='resolved'
    then raise exception 'Alert unavailable' using errcode='22023'; end if;
  update public.platform_alerts set state=p_data->>'state',notes=trim(p_reason),assigned_to=actor where id=p_target;
  result:=jsonb_build_object('state',p_data->>'state');
 elsif p_action='incident_create' then
  insert into public.platform_incidents(id,alert_id,title,severity,assigned_to)
    select p_id,a.id,left(trim(p_data->>'title'),160),a.severity,actor from public.platform_alerts a
    where a.id=p_target and coalesce(length(trim(p_data->>'title')),0) between 3 and 160;
  if not found then raise exception 'Incident requires a recorded alert and title' using errcode='22023'; end if;
  result:=jsonb_build_object('state','detected','id',p_id);
 elsif p_action='incident_update' then
  select jsonb_build_object('state',state,'revision',i.revision) into prior from public.platform_incidents i where id=p_target for update;
  if prior is null or prior->>'state'='resolved' or (p_data->>'revision')::int is distinct from (prior->>'revision')::int
   or coalesce(p_data->>'state','') not in ('investigating','identified','mitigating','monitoring','resolved')
   or (p_data->>'state'='resolved' and (coalesce(length(trim(p_data->>'root')),0)<5 or coalesce(length(trim(p_data->>'prevention')),0)<5)) then
   raise exception 'Incident revision or resolution details unavailable' using errcode='22023'; end if;
  update public.platform_incidents i set state=p_data->>'state',revision=i.revision+1,assigned_to=actor,notes=trim(p_reason),
    root_cause=coalesce(nullif(trim(p_data->>'root'),''),root_cause),
    prevention=coalesce(nullif(trim(p_data->>'prevention'),''),prevention),
    resolved_at=case when p_data->>'state'='resolved' then now() end where id=p_target;
  result:=jsonb_build_object('state',p_data->>'state');
 else
  request_kind:=case p_action when 'payment_review' then 'payment_reconciliation' else p_action end;
  if not (
    (p_action='payment_review' and exists(select 1 from public.billing_orders where id=p_target))
    or (p_action='job_review' and exists(select 1 from public.generation_jobs where id=p_target))
    or (p_action in ('account_restriction','account_restoration') and exists(select 1 from auth.users where id=p_target))
    or (p_action='rate_proposal' and exists(select 1 from public.provider_models where id=p_target)
      and coalesce(p_data->>'rate','') ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$'
      and coalesce(p_data->>'unit','') ~ '^[a-z_]{3,50}$')
  ) then raise exception 'Request target or details unavailable' using errcode='22023'; end if;
  insert into public.platform_requests(id,kind,target,requested_by,reason,details)
    values(p_id,request_kind,p_target,actor,trim(p_reason),
     case when p_action='rate_proposal' then jsonb_build_object('rate',p_data->>'rate','unit',p_data->>'unit') else '{}'::jsonb end);
  result:=jsonb_build_object('state','requested','id',p_id);
 end if;
 perform public.cfa_platform_log(p_action,coalesce(p_target::text,p_id::text),trim(p_reason),prior,result,p_id);
 return result;
end $$;
create unique index platform_audit_correlation on public.admin_audit_events(correlation);

alter table public.notification_events drop constraint notification_events_category_check;
alter table public.notification_events add constraint notification_events_category_check
  check(category in ('production','approvals','publishing','agents','billing','integrations','support'));

create function public.cfa_support_visible(p_ticket uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.support_tickets t where id=p_ticket and t.opened_by=auth.uid()
   and public.cfa_settings_role(t.workspace_id,auth.uid()) is not null)
$$;
create function public.cfa_support_list(p_workspace uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(t) order by updated_at desc),'[]') from (
  select id,subject,category,status,priority,created_at,updated_at from public.support_tickets
  where workspace_id=p_workspace and opened_by=auth.uid() and public.cfa_settings_role(p_workspace,auth.uid()) is not null
  order by updated_at desc limit 75
 ) t
$$;
create function public.cfa_support_thread(p_ticket uuid,p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare staff boolean:=not public.cfa_support_visible(p_ticket) and public.cfa_platform_allowed('support'); t public.support_tickets%rowtype;
begin
 if not staff and not public.cfa_support_visible(p_ticket) then raise exception 'Ticket access denied' using errcode='42501'; end if;
 select * into t from public.support_tickets where id=p_ticket;
 if t.id is null then raise exception 'Ticket unavailable' using errcode='22023'; end if;
 if staff then
  if coalesce(length(trim(p_reason)),0) not between 8 and 500 then raise exception 'Investigation reason required' using errcode='22023'; end if;
  perform public.cfa_platform_log('ticket_investigation',p_ticket::text,trim(p_reason));
 end if;
 return jsonb_build_object('subject',t.subject,'status',t.status,'category',t.category,'revision',t.revision,
  'messages',coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at) from
    (select id,body,internal,created_at,case when actor=t.opened_by then 'Customer' else 'Support' end as author
    from public.support_messages where ticket_id=p_ticket and (staff or not internal) order by created_at desc,id limit 100) m),'[]'));
end $$;
create function public.cfa_support_create(p_id uuid,p_workspace uuid,p_category text,p_subject text,p_body text,p_project uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if public.cfa_settings_role(p_workspace,actor) is null then raise exception 'Workspace access required' using errcode='42501'; end if;
 if not public.cfa_platform_support_intake() then raise exception 'Support intake is paused' using errcode='22023'; end if;
 if p_id is null or coalesce(p_category,'') not in ('account','billing','credits','generation','rendering','publishing','analytics','integrations','performance','feature','other')
  or coalesce(length(trim(p_subject)),0) not between 4 and 140 or coalesce(length(trim(p_body)),0) not between 8 and 5000
  or (p_project is not null and not exists(select 1 from public.projects p join public.brands b on b.id=p.brand_id
       where p.id=p_project and b.workspace_id=p_workspace and public.cfa_can_read_brand(b.id)))
  then raise exception 'Invalid support request' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,613));
 if exists(select 1 from public.support_tickets where id=p_id and opened_by=actor and workspace_id=p_workspace) then return p_id; end if;
 if (select count(*) from public.support_tickets where opened_by=actor and created_at>now()-interval '1 hour')>=5
  then raise exception 'Support rate limit' using errcode='54000'; end if;
 insert into public.support_tickets(id,opened_by,workspace_id,project_id,category,subject)
  values(p_id,actor,p_workspace,p_project,p_category,trim(p_subject));
 insert into public.support_messages(id,ticket_id,actor,body) values(p_id,p_id,actor,trim(p_body));
 return p_id;
end $$;

create function public.cfa_support_reply(p_ticket uuid,p_id uuid,p_body text,p_internal boolean default false,p_status text default null,
 p_priority text default null,p_revision int default null,p_reason text default null)
returns integer language plpgsql security definer set search_path='' as $$
declare t public.support_tickets%rowtype; caller_id uuid:=auth.uid();
 staff boolean:=not public.cfa_support_visible(p_ticket) and public.cfa_platform_allowed('support') and public.cfa_platform_recent_mfa();
begin
 if not staff and not public.cfa_support_visible(p_ticket) then raise exception 'Ticket permission or recent MFA required' using errcode='42501'; end if;
 select * into t from public.support_tickets where id=p_ticket for update;
 if t.id is null or p_id is null or p_internal is null or coalesce(length(trim(p_body)),0) not between 1 and 5000
   or (not staff and (p_internal or p_status is not null or p_priority is not null))
   or (staff and (coalesce(length(trim(p_reason)),0) not between 8 and 500 or p_revision is distinct from t.revision))
   or (p_status is not null and p_status not in ('open','assigned','in_progress','waiting_for_customer','resolved','closed'))
   or (p_priority is not null and p_priority not in ('low','normal','high','urgent')) or t.status='closed'
   then raise exception 'Ticket action unavailable' using errcode='22023'; end if;
 if (select count(*) from public.support_messages where support_messages.actor=auth.uid() and ticket_id=p_ticket and created_at>now()-interval '1 hour')>=30
   then raise exception 'Reply rate limit' using errcode='54000'; end if;
 insert into public.support_messages(id,ticket_id,actor,body,internal) values(p_id,p_ticket,caller_id,trim(p_body),p_internal) on conflict do nothing;
 if not found then return t.revision; end if;
 update public.support_tickets set revision=revision+1,updated_at=now(),assignee=case when staff then caller_id else assignee end,
   status=coalesce(p_status,status),priority=coalesce(p_priority,priority) where id=p_ticket;
 if staff then
  perform public.cfa_platform_log(case when p_internal then 'ticket_internal_note' else 'ticket_reply' end,p_ticket::text,trim(p_reason),
    jsonb_build_object('status',t.status,'priority',t.priority),
    jsonb_build_object('status',coalesce(p_status,t.status),'priority',coalesce(p_priority,t.priority)),p_id);
  if not p_internal then
   insert into public.notification_events(workspace_id,recipient,category,title,target,source_key)
    values(t.workspace_id,t.opened_by,'support','Support replied to your ticket','/support','support_reply:'||p_id) on conflict do nothing;
  end if;
 end if;
 return t.revision+1;
end $$;

create function public.cfa_platform_heartbeat(p_worker uuid,p_token text,p_result text,p_runtime text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_token,'') !~ '^[a-zA-Z0-9_-]{32,128}$' or coalesce(p_runtime,'') !~ '^v?[0-9]{1,3}(\.[0-9]{1,3}){1,3}$'
    or coalesce(p_result,'') not in ('heartbeat','success','failure') then return false; end if;
 update public.platform_worker_registry w set heartbeat_at=now(),runtime=p_runtime,
   last_success=case when p_result='success' then now() else last_success end,
   last_failure=case when p_result='failure' then now() else last_failure end
 where w.id=p_worker and w.enabled and w.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
   and (w.heartbeat_at is null or w.heartbeat_at<now()-interval '30 seconds' or p_result<>'heartbeat');
 return found;
end $$;

create function public.cfa_platform_scan(p_worker uuid,p_token text)
returns int language plpgsql security definer set search_path='' as $$
declare touched int;
begin
 if coalesce(p_token,'') !~ '^[a-zA-Z0-9_-]{32,128}$' or not exists(select 1 from public.platform_worker_registry
   where id=p_worker and category='operations' and enabled and token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex'))
  then raise exception 'Operations worker authentication required' using errcode='42501'; end if;
 if not pg_try_advisory_xact_lock(601269) then return 0; end if;
 insert into public.platform_alerts(source,category,severity)
 select source,category,severity from (
  select 'production:backlog' as source,'generation' as category,'warning' as severity
   where (select count(*) from public.generation_jobs where status='queued')>=(select backlog_threshold from public.platform_config where id)
  union all select 'production:failures','generation','warning'
   where (select count(*) from public.generation_jobs where status='failed' and created_at>now()-interval '1 hour')>=5
  union all select 'worker:'||id,'workers','warning' from public.platform_worker_registry where enabled and continuous
   and heartbeat_at<now()-make_interval(mins=>stale_minutes)
  union all select 'billing:'||id,'billing','warning' from public.billing_orders where state in ('refund_review','reconciliation_required')
  union all select 'publishing:'||id,'publishing','warning' from public.publishing_jobs where status='reconciliation_required'
  union all select 'analytics:recent_failures','analytics','warning'
   where exists(select 1 from public.analytics_sync_jobs where state='failed' and updated_at>now()-interval '1 day')
 ) findings on conflict(source) do update set last_seen=now()
 where platform_alerts.state<>'resolved';
 get diagnostics touched=row_count;
 return touched;
end $$;

revoke all on function public.cfa_platform_role(),public.cfa_platform_recent_mfa(),public.cfa_platform_allowed(text),
 public.cfa_platform_access(),public.cfa_platform_admin_audit(),public.cfa_platform_log(text,text,text,jsonb,jsonb,uuid),
 public.cfa_platform_list(text,text,text,uuid,int,int),public.cfa_platform_overview(int),public.cfa_platform_action(text,uuid,uuid,text,jsonb),
 public.cfa_support_visible(uuid),public.cfa_support_list(uuid),public.cfa_support_thread(uuid,text),
 public.cfa_support_create(uuid,uuid,text,text,text,uuid),public.cfa_support_reply(uuid,uuid,text,boolean,text,text,int,text),
 public.cfa_platform_heartbeat(uuid,text,text,text),public.cfa_platform_scan(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.cfa_platform_access(),public.cfa_platform_list(text,text,text,uuid,int,int),
 public.cfa_platform_overview(int),public.cfa_platform_action(text,uuid,uuid,text,jsonb),
 public.cfa_support_list(uuid),public.cfa_support_thread(uuid,text),public.cfa_support_create(uuid,uuid,text,text,text,uuid),
 public.cfa_support_reply(uuid,uuid,text,boolean,text,text,int,text) to authenticated;
grant execute on function public.cfa_platform_heartbeat(uuid,text,text,text),public.cfa_platform_scan(uuid,text) to service_role;

commit;
