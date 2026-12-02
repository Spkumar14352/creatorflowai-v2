begin;
create table public.workspace_spend_limits (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  revision integer not null default 1,
  per_generation numeric(20,6) check(per_generation>=0),
  per_project numeric(20,6) check(per_project>=0),
  daily numeric(20,6) check(daily>=0),
  monthly numeric(20,6) check(monthly>=0),
  updated_at timestamptz not null default now()
);
create table public.workspace_invitations (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brand_id uuid,
  email text not null,
  workspace_role text not null check(workspace_role in ('manager','creator','reviewer','publisher','viewer','billing')),
  brand_role text check(brand_role in ('manager','creator','reviewer','publisher','viewer')),
  token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(), rotated_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '48 hours',
  consumed_at timestamptz, revoked_at timestamptz,
  foreign key(workspace_id,brand_id) references public.brands(workspace_id,id),
  check((brand_id is null)=(brand_role is null))
);
create index workspace_invitations_tenant on public.workspace_invitations(workspace_id,created_at desc);
create unique index workspace_invitation_open on public.workspace_invitations(workspace_id,email) where consumed_at is null and revoked_at is null;
alter table public.workspace_spend_limits enable row level security;
alter table public.workspace_invitations enable row level security;
revoke all on public.workspace_spend_limits,public.workspace_invitations from public,anon,authenticated,service_role;

create function public.cfa_spend_limits(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.cfa_settings_role(p_workspace,auth.uid()) in ('owner','billing'),false) then
   raise exception 'Workspace finance role required' using errcode='42501'; end if;
 return coalesce((select to_jsonb(s)-'workspace_id' from public.workspace_spend_limits s where workspace_id=p_workspace),
   '{"revision":0,"per_generation":null,"per_project":null,"daily":null,"monthly":null}'::jsonb);
end $$;

create function public.cfa_set_spend_limits(p_workspace uuid,p_revision integer,p_limits jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare wallet uuid; current_revision integer; saved int;
begin
 if not coalesce(public.cfa_settings_role(p_workspace,auth.uid()) in ('owner','billing'),false) then
  raise exception 'Workspace finance role required' using errcode='42501'; end if;
 if jsonb_typeof(p_limits) is distinct from 'object' or length(p_limits::text)>500 or exists(
  select 1 from jsonb_each(p_limits) x where x.key not in ('per_generation','per_project','daily','monthly') or (
    x.value<>'null'::jsonb and (jsonb_typeof(x.value) not in ('number','string') or x.value#>>'{}' !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$')))
  then raise exception 'Invalid credit limit' using errcode='22023'; end if;
 select id into wallet from public.credit_accounts where workspace_id=p_workspace for update;
 if not found then raise exception 'Workspace credit account unavailable' using errcode='22023'; end if;
 if not coalesce(public.cfa_settings_role(p_workspace,auth.uid()) in ('owner','billing'),false) then
  raise exception 'Workspace finance role required' using errcode='42501'; end if;
 select revision into current_revision from public.workspace_spend_limits s where workspace_id=p_workspace;
 if p_revision is distinct from coalesce(current_revision,0) then raise exception 'Credit limits changed' using errcode='40001'; end if;
 insert into public.workspace_spend_limits(workspace_id,revision,per_generation,per_project,daily,monthly)
 values(p_workspace,p_revision+1,(p_limits->>'per_generation')::numeric,(p_limits->>'per_project')::numeric,
   (p_limits->>'daily')::numeric,(p_limits->>'monthly')::numeric)
 on conflict(workspace_id) do update set revision=excluded.revision,per_generation=excluded.per_generation,
 per_project=excluded.per_project,daily=excluded.daily,monthly=excluded.monthly,updated_at=now()
 returning revision into saved;
 insert into public.settings_audit(workspace_id,actor,action,target)
 values(p_workspace,auth.uid(),'spend_limits_updated',saved::text);
 return saved;
end $$;

create index cfa_reservations_budget_account on public.production_reservations(account_id,closed_at);
create function public.cfa_enforce_spend_limits()
returns trigger language plpgsql security definer set search_path='' as $$
declare settings public.workspace_spend_limits%rowtype; scope_workspace uuid; project uuid;
  project_spend numeric; day_spend numeric; month_spend numeric; now_utc timestamp:=clock_timestamp() at time zone 'UTC';
  today timestamptz; month_start timestamptz;
begin
 select workspace_id into scope_workspace from public.credit_accounts where id=new.account_id for update;
 select * into settings from public.workspace_spend_limits where workspace_id=scope_workspace;
 if not found or new.credits=0 then return new; end if;
 if settings.per_generation is not null and new.credits>settings.per_generation then
  raise exception 'Per-generation credit cap exceeded' using errcode='23514'; end if;
 if settings.per_project is null and settings.daily is null and settings.monthly is null then return new; end if;
 select project_id into strict project from public.generation_jobs where id=new.job_id;
 today:=date_trunc('day',now_utc) at time zone 'UTC';
 month_start:=date_trunc('month',now_utc) at time zone 'UTC';
 select coalesce(sum(cost) filter(where j.project_id=project),0),
  coalesce(sum(cost) filter(where r.closed_at is null or r.closed_at>=today),0),
  coalesce(sum(cost) filter(where r.closed_at is null or r.closed_at>=month_start),0)
 into project_spend,day_spend,month_spend
 from public.production_reservations r join public.generation_jobs j on j.id=r.job_id
 cross join lateral (select case when r.closed_at is null then r.credits else coalesce(r.actual_credits,r.credits) end as cost) v
 where r.account_id=new.account_id and (j.project_id=project or r.closed_at is null or r.closed_at>=month_start);
 if (settings.per_project is not null and project_spend+new.credits>settings.per_project)
  or (settings.daily is not null and day_spend+new.credits>settings.daily)
  or (settings.monthly is not null and month_spend+new.credits>settings.monthly)
  then raise exception 'Configured credit budget exceeded' using errcode='23514'; end if;
 return new;
end $$;
create trigger cfa_enforce_spend_limits before insert on public.production_reservations
 for each row execute function public.cfa_enforce_spend_limits();

create function public.cfa_invitation_list(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.cfa_settings_role(p_workspace,auth.uid()) is distinct from 'owner' then
  raise exception 'Workspace owner required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(i)-'token_hash'-'created_by' order by created_at desc) from (
  select * from public.workspace_invitations where workspace_id=p_workspace order by created_at desc limit 100
 ) i),'[]');
end $$;

create function public.cfa_invitation_manage(p_workspace uuid,p_id uuid,p_action text,p_token_hash text default null,p_email text default null,
 p_role text default null,p_brand uuid default null,p_brand_role text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); recipient text:=lower(trim(p_email)); old public.workspace_invitations%rowtype;
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 if public.cfa_settings_role(p_workspace,actor) is distinct from 'owner' then raise exception 'Workspace owner required' using errcode='42501'; end if;
 if p_id is null or coalesce(p_action,'') not in ('create','rotate','revoke') or
   (p_action<>'revoke' and coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$')
   then raise exception 'Invalid invitation operation' using errcode='22023'; end if;
 if p_action<>'revoke' and (select count(*) from public.settings_audit where workspace_id=p_workspace
    and action in ('invitation_create','invitation_rotate') and created_at>now()-interval '1 hour')>=10
   then raise exception 'Invitation rate limit' using errcode='54000'; end if;
 if p_action='create' then
  if coalesce(length(recipient),0) not between 3 and 254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    or (p_brand is not null and not exists(select 1 from public.brands where workspace_id=p_workspace and id=p_brand and archived_at is null))
    then raise exception 'Invalid invitation recipient or brand' using errcode='22023'; end if;
  update public.workspace_invitations set revoked_at=now() where workspace_id=p_workspace and email=recipient and
    expires_at<=now() and consumed_at is null and revoked_at is null;
  insert into public.workspace_invitations(id,workspace_id,brand_id,email,workspace_role,brand_role,token_hash,created_by)
  values(p_id,p_workspace,p_brand,recipient,p_role,p_brand_role,p_token_hash,actor);
 else
  select * into old from public.workspace_invitations where id=p_id and workspace_id=p_workspace for update;
  if not found or old.consumed_at is not null or old.revoked_at is not null then
    raise exception 'Invitation unavailable' using errcode='22023'; end if;
  if p_action='revoke' then update public.workspace_invitations set revoked_at=now() where id=p_id;
  else update public.workspace_invitations set token_hash=p_token_hash,
    rotated_at=now(),expires_at=now()+interval '48 hours' where id=p_id;
  end if;
 end if;
 insert into public.settings_audit(workspace_id,actor,action,target) values(p_workspace,actor,'invitation_'||p_action,p_id::text);
 return p_id;
end $$;

create function public.cfa_invitation_accept(p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); recipient text; invite public.workspace_invitations%rowtype; token text;
begin
 if actor is null or coalesce(p_token,'') !~ '^[a-f0-9]{64}$' then raise exception 'Invitation unavailable' using errcode='42501'; end if;
 select lower(trim(email)) into recipient from auth.users where id=actor and email_confirmed_at is not null;
 if recipient is null then raise exception 'Verify the invited email first' using errcode='42501'; end if;
 token:=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 select * into invite from public.workspace_invitations where token_hash=token;
 if not found or invite.email<>recipient then raise exception 'Invitation unavailable' using errcode='42501'; end if;
 perform 1 from public.workspaces where id=invite.workspace_id for update;
 select * into invite from public.workspace_invitations where token_hash=token for update;
 if not found or invite.email<>recipient or invite.expires_at<=now() or invite.revoked_at is not null or invite.consumed_at is not null
  or (invite.brand_id is not null and not exists(select 1 from public.brands where workspace_id=invite.workspace_id and id=invite.brand_id and archived_at is null))
  or exists(select 1 from public.workspace_members where workspace_id=invite.workspace_id and user_id=actor)
  then raise exception 'Invitation unavailable' using errcode='42501'; end if;
 insert into public.workspace_members(workspace_id,user_id,role) values(invite.workspace_id,actor,invite.workspace_role);
 if invite.brand_id is not null then
  insert into public.brand_members(workspace_id,brand_id,user_id,role) values(invite.workspace_id,invite.brand_id,actor,invite.brand_role);
 end if;
 update public.workspace_invitations set consumed_at=now() where id=invite.id;
 insert into public.settings_audit(workspace_id,actor,action,target) values(invite.workspace_id,actor,'invitation_accepted',invite.id::text);
 return jsonb_build_object('workspace',invite.workspace_id,'brand',invite.brand_id);
end $$;

create function public.cfa_personal_export()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
 return jsonb_build_object('exported_at',now(),'profile',(select jsonb_build_object('display_name',display_name) from public.profiles where user_id=actor),
 'preferences',(select to_jsonb(p)-'id'-'user_id' from public.user_preferences p where user_id=actor),
 'memberships',coalesce((select jsonb_agg(jsonb_build_object('workspace',m.workspace_id,'name',w.name,'role',m.role))
 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id where m.user_id=actor),'[]'::jsonb),
 'projects',coalesce((select jsonb_agg(to_jsonb(x)) from (
   select id,brand_id,name,content_type,status,created_at from public.projects
    where created_by=actor and public.cfa_can_read_brand(brand_id) order by created_at desc limit 250
 ) x),'[]'),
 'tickets',coalesce((select jsonb_agg(to_jsonb(t)) from (
   select id,workspace_id,subject,status,category,created_at from public.support_tickets where opened_by=actor
     and public.cfa_settings_role(workspace_id,actor) is not null order by created_at desc limit 100
 ) t),'[]'));
end $$;

create function public.cfa_deletion_review(p_workspace uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or (p_workspace is not null and public.cfa_settings_role(p_workspace,actor) is distinct from 'owner')
   then raise exception 'Deletion review access denied' using errcode='42501'; end if;
 return jsonb_build_object('state','review_required','owners_to_replace',coalesce((
   select jsonb_agg(w.id) from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
    where p_workspace is null and m.user_id=actor and m.role='owner' and not exists(
      select 1 from public.workspace_members other where other.workspace_id=m.workspace_id and other.role='owner' and other.user_id<>actor)
 ),'[]'::jsonb),'active_generation_jobs',(
   select count(*) from public.generation_jobs j join public.brands b on b.id=j.brand_id
    where j.status in ('queued','processing') and (b.workspace_id=p_workspace or (p_workspace is null and j.approved_by=actor))
 ),'open_generation_reservations',(
   select count(*) from public.production_reservations r join public.generation_jobs j on j.id=r.job_id
    join public.credit_accounts a on a.id=r.account_id
    where r.closed_at is null and (a.workspace_id=p_workspace or (p_workspace is null and j.approved_by=actor))
 ),'manual_review',jsonb_build_array('Check active renders, publishing and scheduled workflows',
   'Resolve pending reservations and payment or refund reconciliation', 'Determine legal retention for billing, ledger and audit records',
   'Record verified identity and explicit authorization before any execution'));
end $$;
revoke all on function public.cfa_deletion_review(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_deletion_review(uuid) to authenticated;

revoke all on function public.cfa_spend_limits(uuid),public.cfa_set_spend_limits(uuid,integer,jsonb),
 public.cfa_enforce_spend_limits(),public.cfa_invitation_list(uuid),
 public.cfa_invitation_manage(uuid,uuid,text,text,text,text,uuid,text),public.cfa_invitation_accept(text),
 public.cfa_personal_export() from public,anon,authenticated,service_role;
grant execute on function public.cfa_spend_limits(uuid),public.cfa_set_spend_limits(uuid,integer,jsonb),public.cfa_invitation_list(uuid),
 public.cfa_invitation_manage(uuid,uuid,text,text,text,text,uuid,text),public.cfa_invitation_accept(text),
 public.cfa_personal_export() to authenticated;
-- Preserve append-only financial records even when a trusted integration accidentally calls truncate.
revoke update,delete,truncate on public.credit_ledger,public.admin_audit_events from public,anon,authenticated,service_role;
create function public.cfa_security_readiness()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_platform_allowed('security') then raise exception 'Platform access denied' using errcode='42501'; end if;
 return jsonb_build_object('Migration','Phase 7A present in this database','Administrator assurance','Verified AAL2 for this session',
  'Sensitive actions',case when public.cfa_platform_recent_mfa() then 'Recent verified factor' else 'Step-up required' end,
  'Private media bucket',case when exists(select 1 from storage.buckets where id='cfa-private-media' and not public)
    then 'Private bucket observed' else 'Configuration required' end,
  'Provider vault',case when has_table_privilege('authenticated','public.ai_credentials','SELECT') then 'Failed — browser privilege'
    else 'Browser SELECT denied' end,
  'Worker observations',case when exists(select 1 from public.platform_worker_registry where enabled and heartbeat_at is not null)
    then 'Heartbeat records present' else 'Configuration required' end,
  'Hosted verification','Requires staging evidence');
end $$;
revoke all on function public.cfa_security_readiness() from public,anon,authenticated,service_role;
grant execute on function public.cfa_security_readiness() to authenticated;

commit;
