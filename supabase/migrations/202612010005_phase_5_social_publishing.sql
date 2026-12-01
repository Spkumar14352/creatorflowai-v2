begin;

alter table public.social_accounts add column profile_url text,
  add column scopes text[] not null default '{}', add column token_expires_at timestamptz;
alter table public.publishing_jobs add column authorized_by uuid references auth.users(id) on delete set null,
  add column authorized_at timestamptz, add column timezone text not null default 'UTC',
  add column executed_at timestamptz, add column updated_at timestamptz not null default now(),
  add column approved_size bigint, add column published_url text, add column failure_code text, add column cancelled_at timestamptz,
  add column attempt_count integer not null default 0 check(attempt_count>=0);
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid='public.publishing_jobs'::regclass and contype='c'
    and pg_get_constraintdef(oid) like '%scheduled%' and pg_get_constraintdef(oid) like '%uploading%'
  loop execute format('alter table public.publishing_jobs drop constraint %I',c.conname); end loop;
end;
$$;
alter table public.publishing_jobs add constraint publishing_job_states check(status in
  ('draft','scheduled','validating','uploading','processing','private_confirmed','published','failed','cancelled',
   'reconciliation_required','blocked_by_approval','blocked_by_authentication'));
create index publishing_due_idx on public.publishing_jobs(scheduled_at,id) where status='scheduled';
create unique index publishing_new_active_export_idx on public.publishing_jobs(brand_id,export_id,social_account_id)
  where authorized_by is not null and status<>'cancelled';
create unique index publishing_account_post_idx on public.publishing_jobs(social_account_id,external_post_id)
  where external_post_id is not null and authorized_by is not null;

create table public.publishing_provider_config (
  platform text primary key check(platform in ('youtube','instagram','facebook','tiktok','linkedin')),
  readiness text not null check(readiness in ('not_configured','development_testing','staging_verified','available','restricted','temporarily_unavailable')),
  private_only boolean not null default true
);
alter table public.publishing_provider_config enable row level security;
revoke all on public.publishing_provider_config from public,anon,authenticated,service_role;
grant select on public.publishing_provider_config to authenticated,service_role;
create policy publishing_provider_config_read on public.publishing_provider_config for select to authenticated using(true);

create table public.social_oauth_states (
  state_hash text primary key check(state_hash ~ '^[0-9a-f]{64}$'),
  brand_id uuid not null references public.brands(id),
  actor_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid,
  protected_verifier text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  foreign key(brand_id,account_id) references public.social_accounts(brand_id,id)
);
create index social_oauth_expiry_idx on public.social_oauth_states(expires_at);
alter table public.social_oauth_states enable row level security;
revoke all on public.social_oauth_states from public,anon,authenticated,service_role;

create table public.publishing_attempts (
  job_id uuid primary key references public.publishing_jobs(id),
  lease uuid not null,
  leased_until timestamptz not null,
  upload_ref text
);
alter table public.publishing_attempts enable row level security;
revoke all on public.publishing_attempts from public,anon,authenticated,service_role;

-- Browser and routine worker writes go through scoped transition functions.
revoke insert,update,delete,truncate on public.publishing_jobs,public.publishing_events,public.social_accounts,public.social_credentials_refs
  from public,anon,authenticated,service_role;
grant select on public.social_accounts,public.social_credentials_refs to service_role;

create function public.cfa_publishing_role(p_brand uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.brand_members bm join public.workspace_members wm using(workspace_id,user_id)
    join public.brands b on b.id=bm.brand_id and b.workspace_id=bm.workspace_id
    where bm.brand_id=p_brand and bm.user_id=p_actor and b.archived_at is null and bm.role in ('manager','publisher'));
$$;
create function public.cfa_valid_youtube_metadata(p_meta jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare tag jsonb;
begin
  if jsonb_typeof(p_meta) is distinct from 'object' then return false; end if;
  if jsonb_typeof(p_meta->'title') is distinct from 'string' or coalesce(length(trim(p_meta->>'title')),0) not between 1 and 100
    or p_meta->>'title' ~ '[<>]' or jsonb_typeof(p_meta->'description') is distinct from 'string'
    or octet_length(p_meta->>'description')>5000 or p_meta->>'description' ~ '[<>]'
    or jsonb_typeof(p_meta->'tags') is distinct from 'array'
    or jsonb_typeof(p_meta->'category') is distinct from 'string'
    or coalesce(p_meta->>'category','') !~ '^[0-9]{1,3}$'
    or coalesce(p_meta->>'privacy','') not in ('private','unlisted','public')
    or jsonb_typeof(p_meta->'madeForKids') is distinct from 'boolean'
    or jsonb_typeof(p_meta->'synthetic') is distinct from 'boolean'
    or exists(select 1 from jsonb_object_keys(p_meta) k where k not in ('title','description','tags','category','privacy','madeForKids','synthetic'))
  then return false; end if;
  if jsonb_array_length(p_meta->'tags')>40 then return false; end if;
  for tag in select value from jsonb_array_elements(p_meta->'tags') loop
    if jsonb_typeof(tag) is distinct from 'string' or length(trim(tag #>> '{}')) not between 1 and 100 then return false; end if;
  end loop;
  return (select coalesce(sum(length(value)+case when value like '% %' then 3 else 1 end),0)
    from jsonb_array_elements_text(p_meta->'tags'))<=500;
end;
$$;

create or replace function public.cfa_request_review(
  p_brand uuid,p_id uuid,p_export uuid,p_asset uuid,p_project uuid,p_reviewer uuid,
  p_predecessor uuid,p_metadata jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); artifact public.asset_versions%rowtype; output public.exports%rowtype;
  prior public.review_requests%rowtype; existing public.review_requests%rowtype; project_key uuid; export_key uuid; metadata jsonb;
begin
  if coalesce(public.cfa_review_role(p_brand,actor),'') not in ('manager','creator')
    then raise exception 'Review submission requires write access' using errcode='42501'; end if;
  if p_id is null or (p_export is null)=(p_asset is null)
    or coalesce(public.cfa_review_role(p_brand,p_reviewer),'') not in ('manager','reviewer')
    or jsonb_typeof(p_metadata) is distinct from 'object' or length(p_metadata::text)>16000
    then raise exception 'Choose an exact artifact and an eligible reviewer' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each(p_metadata)
    where key not in ('title','description','licensing','youtube') or (key<>'youtube' and jsonb_typeof(value)<>'string'))
    or coalesce(length(trim(p_metadata->>'title')),0) not between 1 and 160
    then raise exception 'Invalid review metadata' using errcode='22023'; end if;

  select * into existing from public.review_requests where id=p_id and brand_id=p_brand;
  if found then
    if existing.requested_by=actor and existing.assigned_reviewer_id=p_reviewer and
      existing.predecessor_id is not distinct from p_predecessor and existing.reviewed_metadata->'submitted'=p_metadata
      and ((p_export is not null and existing.export_id=p_export) or
           (p_asset is not null and existing.output_version_id=p_asset and existing.reviewed_metadata->>'projectId'=p_project::text))
      then return existing.id; end if;
    raise exception 'Review identifier already used' using errcode='23505';
  end if;

  if p_export is not null then
    select * into output from public.exports where id=p_export and brand_id=p_brand and status='verified'
      and verified_at is not null for share;
    if not found then raise exception 'Verified export unavailable' using errcode='P0002'; end if;
    project_key:=output.project_id;
    p_asset:=output.output_version_id;
    export_key:=output.id;
  else
    project_key:=p_project;
  end if;

  perform 1 from public.projects where id=project_key and brand_id=p_brand and archived_at is null for share;
  if not found then raise exception 'An active linked project is required' using errcode='P0002'; end if;
  select v.* into artifact from public.asset_versions v join public.media_assets a on a.brand_id=v.brand_id and a.id=v.asset_id
    where v.id=p_asset and v.brand_id=p_brand and v.verified_at is not null and a.archived_at is null
      and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes>0 for share of v,a;
  if not found then raise exception 'Verified artifact with a checksum is required' using errcode='22023'; end if;

  if p_metadata ? 'youtube' and (
      output.id is null or output.export_type='review_asset' or artifact.mime_type<>'video/mp4'
      or not public.cfa_valid_youtube_metadata(p_metadata->'youtube')
    ) then raise exception 'YouTube metadata requires a verified MP4 export and valid settings' using errcode='22023'; end if;

  if p_predecessor is not null then
    select r.* into prior from public.review_requests r join public.exports e on e.id=r.export_id and e.brand_id=r.brand_id
      where r.id=p_predecessor and r.brand_id=p_brand and e.project_id=project_key for share of r;
    if not found or not exists(select 1 from public.review_decisions d where d.request_id=prior.id and d.brand_id=p_brand
      and d.decision in ('changes_requested','rejected','revoked'))
      then raise exception 'The earlier review cannot be resubmitted' using errcode='22023'; end if;
    if prior.file_checksum=artifact.checksum and prior.reviewed_metadata->'submitted'=p_metadata
      then raise exception 'Resubmission requires a revised file or metadata' using errcode='22023'; end if;
  end if;

  if export_key is null then
    insert into public.exports(brand_id,project_id,output_version_id,export_type,status,verified_at,settings)
      values(p_brand,project_key,artifact.id,'review_asset','verified',now(),'{}') returning id into export_key;
  end if;
  metadata:=jsonb_build_object('submitted',p_metadata,'projectId',project_key,'mimeType',artifact.mime_type,
    'sizeBytes',artifact.size_bytes,'exportSettings',coalesce(output.settings,'{}'));
  insert into public.review_requests(id,brand_id,export_id,requested_by,checklist,output_version_id,file_checksum,
    assigned_reviewer_id,predecessor_id,reviewed_metadata)
    values(p_id,p_brand,export_key,actor,'{}',artifact.id,artifact.checksum,p_reviewer,p_predecessor,metadata);
  return p_id;
end;
$$;


create function public.cfa_oauth_begin(p_brand uuid,p_actor uuid,p_account uuid,p_hash text,p_verifier text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.cfa_publishing_role(p_brand,p_actor) or (p_account is not null and not exists(
    select 1 from public.social_accounts where brand_id=p_brand and id=p_account and platform='youtube'))
    then raise exception 'Publishing authority required' using errcode='42501'; end if;
  if coalesce(p_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(length(p_verifier),0) not between 16 and 2000
    then raise exception 'Invalid authorization state' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
  delete from public.social_oauth_states where actor_id=p_actor and expires_at<=now();
  if (select count(*) from public.social_oauth_states where actor_id=p_actor)>=5
    then raise exception 'Too many active OAuth requests' using errcode='54000'; end if;
  insert into public.social_oauth_states(state_hash,brand_id,actor_id,account_id,protected_verifier,expires_at)
    values(p_hash,p_brand,p_actor,p_account,p_verifier,now()+interval '10 minutes');
end;
$$;

create function public.cfa_oauth_consume(p_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state public.social_oauth_states%rowtype;
begin
  delete from public.social_oauth_states where state_hash=p_hash returning * into state;
  if not found or state.expires_at<=now() or not public.cfa_publishing_role(state.brand_id,state.actor_id) then return null; end if;
  return jsonb_build_object('brandId',state.brand_id,'actorId',state.actor_id,'accountId',state.account_id,'verifier',state.protected_verifier);
end;
$$;

create function public.cfa_connect_youtube(p_brand uuid,p_actor uuid,p_account uuid,p_external text,p_name text,p_profile text,
  p_scopes text[],p_expires timestamptz,p_secret text)
returns uuid language plpgsql security definer set search_path='' as $$
declare id_value uuid;
begin
  if not public.cfa_publishing_role(p_brand,p_actor) then raise exception 'Publishing authority required' using errcode='42501'; end if;
  if coalesce(p_external,'') !~ '^UC[A-Za-z0-9_-]{22}$' or coalesce(length(trim(p_name)),0) not between 1 and 160
    or p_scopes is null or not p_scopes @> array['https://www.googleapis.com/auth/youtube.upload','https://www.googleapis.com/auth/youtube.readonly']
    or p_expires is null or p_expires<=now() or coalesce(length(p_secret),0) not between 20 and 30000
    then raise exception 'Verified OAuth identity or scope unavailable' using errcode='22023'; end if;
  if p_account is not null and not exists(select 1 from public.social_accounts where id=p_account and brand_id=p_brand
    and platform='youtube' and external_account_id=p_external)
    then raise exception 'Reconnect the same channel' using errcode='22023'; end if;
  insert into public.social_accounts(brand_id,platform,external_account_id,display_name,connection_state,verified_at,profile_url,scopes,token_expires_at)
    values(p_brand,'youtube',p_external,trim(p_name),'connected',now(),p_profile,p_scopes,p_expires)
    on conflict(brand_id,platform,external_account_id) do update set display_name=excluded.display_name,
      connection_state='connected',verified_at=now(),profile_url=excluded.profile_url,scopes=excluded.scopes,token_expires_at=excluded.token_expires_at
    returning id into id_value;
  insert into public.social_credentials_refs(social_account_id,secret_ref) values(id_value,p_secret)
    on conflict(social_account_id) do update set secret_ref=excluded.secret_ref;
  return id_value;
end;
$$;

create function public.cfa_social_connection_update(p_brand uuid,p_actor uuid,p_account uuid,p_action text,p_expected text default null,
  p_replacement text default null,p_expires timestamptz default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare account public.social_accounts%rowtype;
begin
  if p_actor is not null and not public.cfa_publishing_role(p_brand,p_actor)
    then raise exception 'Publishing authority required' using errcode='42501'; end if;
  select * into account from public.social_accounts where id=p_account and brand_id=p_brand and platform='youtube' for update;
  if not found then return false; end if;
  if p_action='disconnect' and p_actor is not null then
    delete from public.social_credentials_refs where social_account_id=p_account;
    update public.social_accounts set connection_state='disconnected',token_expires_at=null,scopes='{}' where id=p_account;
    return true;
  end if;
  if account.connection_state='disconnected' or not exists(select 1 from public.social_credentials_refs
    where social_account_id=p_account and secret_ref=p_expected) then return false; end if;
  if p_action in ('refresh','verify') and p_expires>now() then
    if p_replacement is not null then update public.social_credentials_refs set secret_ref=p_replacement where social_account_id=p_account; end if;
    update public.social_accounts set connection_state='connected',token_expires_at=p_expires,
      verified_at=case when p_action='verify' then now() else verified_at end where id=p_account;
    return true;
  elsif p_action in ('expired','permission_required','error') then
    update public.social_accounts set connection_state=p_action where id=p_account;
    return true;
  end if;
  return false;
end;
$$;

create function public.cfa_publishing_export(p_brand uuid,p_approval uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('exportId',e.id,'projectId',e.project_id,'versionId',v.id,'assetId',v.asset_id,
    'path',v.storage_path,'checksum',v.checksum,'size',v.size_bytes,'settings',r.reviewed_metadata#>'{submitted,youtube}')
  from public.review_decisions d join public.review_requests r on r.brand_id=d.brand_id and r.id=d.request_id and r.export_id=d.export_id
  join public.exports e on e.id=r.export_id and e.brand_id=r.brand_id
  join public.projects p on p.id=e.project_id and p.brand_id=e.brand_id
  join public.asset_versions v on v.id=e.output_version_id and v.brand_id=e.brand_id
  join public.media_assets a on a.id=v.asset_id and a.brand_id=v.brand_id
  where d.id=p_approval and d.brand_id=p_brand and d.decision='approved' and d.reviewer_id is not null
    and not exists(select 1 from public.review_decisions newer where newer.request_id=r.id and newer.decision='revoked')
    and not exists(select 1 from public.review_requests successor where successor.brand_id=p_brand and
      (successor.predecessor_id=r.id or (successor.export_id=e.id and successor.created_at>r.created_at
        and successor.reviewed_metadata->'submitted' is distinct from r.reviewed_metadata->'submitted')))
    and e.status='verified' and e.verified_at is not null and e.export_type<>'review_asset'
    and e.settings=r.reviewed_metadata->'exportSettings' and p.archived_at is null and a.archived_at is null
    and v.id=r.output_version_id and v.checksum=r.file_checksum and v.checksum=d.file_checksum
    and v.verified_at is not null and v.mime_type='video/mp4' and v.size_bytes between 1 and 8388608
    and public.cfa_valid_youtube_metadata(r.reviewed_metadata#>'{submitted,youtube}');
$$;

create function public.cfa_publishing_options(p_brand uuid)
returns table(approval_id uuid,export_id uuid,project_id uuid,asset_id uuid,version_id uuid,checksum text,size_bytes bigint,settings jsonb)
language sql stable security definer set search_path='' as $$
  select d.id,(x.value->>'exportId')::uuid,(x.value->>'projectId')::uuid,(x.value->>'assetId')::uuid,
    (x.value->>'versionId')::uuid,x.value->>'checksum',(x.value->>'size')::bigint,x.value->'settings'
  from public.review_decisions d
  cross join lateral (select public.cfa_publishing_export(p_brand,d.id) as value) x
  where public.cfa_publishing_role(p_brand,auth.uid()) and d.brand_id=p_brand and d.decision='approved' and x.value is not null
  order by d.created_at desc,d.id limit 100;
$$;

create function public.cfa_write_publishing(p_brand uuid,p_id uuid,p_action text,p_approval uuid default null,
  p_account uuid default null,p_planner uuid default null,p_when timestamptz default null,p_zone text default 'UTC',p_authorize boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); artifact jsonb; job public.publishing_jobs%rowtype; state text; account public.social_accounts%rowtype;
  platform_ready public.publishing_provider_config%rowtype; schedule_time timestamptz;
begin
  if not public.cfa_publishing_role(p_brand,actor) then raise exception 'Publishing authority required' using errcode='42501'; end if;
  if p_id is null or coalesce(p_action,'') not in ('draft','schedule','now','cancel')
    then raise exception 'Invalid publishing operation' using errcode='22023'; end if;
  select * into job from public.publishing_jobs where id=p_id and brand_id=p_brand for update;
  if p_action='cancel' then
    if job.status='cancelled' then return job.id; end if;
    if job.id is null or job.status not in ('draft','scheduled','blocked_by_approval','blocked_by_authentication')
      then raise exception 'This job cannot be cancelled here' using errcode='22023'; end if;
    update public.publishing_jobs set status='cancelled',cancelled_at=now(),updated_at=now() where id=p_id;
    insert into public.publishing_events(brand_id,publishing_job_id,event_type) values(p_brand,p_id,'cancelled');
    return p_id;
  end if;
  if job.id is not null and (job.status not in ('draft','scheduled') or job.approval_id<>p_approval
    or job.social_account_id<>p_account or job.planner_item_id is distinct from p_planner)
    then raise exception 'Create a new job when changing approval, destination, or planner item' using errcode='22023'; end if;
  artifact:=public.cfa_publishing_export(p_brand,p_approval);
  if artifact is null then raise exception 'Exact approval is unavailable' using errcode='22023'; end if;
  select * into account from public.social_accounts where id=p_account and brand_id=p_brand and platform='youtube';
  if not found or account.connection_state<>'connected' or account.verified_at is null
    then raise exception 'Verified connected channel required' using errcode='22023'; end if;
  select * into platform_ready from public.publishing_provider_config where platform='youtube';
  if not found or platform_ready.readiness not in ('development_testing','staging_verified','available')
    or ((platform_ready.private_only or platform_ready.readiness<>'available') and artifact#>>'{settings,privacy}'<>'private')
    then raise exception 'Approved privacy setting is unavailable for this environment' using errcode='22023'; end if;
  if p_planner is not null and not exists(select 1 from public.planner_items where id=p_planner and brand_id=p_brand
    and project_id=(artifact->>'projectId')::uuid and status<>'published'
    and (platform is null or platform='YouTube'))
    then raise exception 'Planner item does not match the approved project' using errcode='22023'; end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_zone)
    then raise exception 'Invalid IANA time zone' using errcode='22023'; end if;
  if p_action<>'draft' and p_authorize is distinct from true
    then raise exception 'Explicit publishing authorization required' using errcode='42501'; end if;
  if p_action='schedule' and (p_when is null or p_when<now()-interval '1 minute' or p_when>now()+interval '1 year')
    then raise exception 'Choose a valid schedule' using errcode='22023'; end if;
  state:=case when p_action='draft' then 'draft' else 'scheduled' end;
  schedule_time:=case when p_action='now' then now() when p_action='schedule' then p_when end;
  if job.id is null then
    insert into public.publishing_jobs(id,brand_id,export_id,approval_id,social_account_id,planner_item_id,metadata,scheduled_at,
      status,idempotency_key,authorized_by,authorized_at,timezone,approved_size)
      values(p_id,p_brand,(artifact->>'exportId')::uuid,p_approval,p_account,p_planner,artifact->'settings',schedule_time,state,
        'publish:'||p_id,actor,case when state='scheduled' then now() end,p_zone,(artifact->>'size')::bigint);
  elsif job.status=state and job.scheduled_at is not distinct from schedule_time and job.timezone=p_zone then return job.id;
  else update public.publishing_jobs set scheduled_at=schedule_time,status=state,timezone=p_zone,authorized_by=actor,
    authorized_at=case when state='scheduled' then now() end,updated_at=now() where id=p_id;
  end if;
  insert into public.publishing_events(brand_id,publishing_job_id,event_type) values(p_brand,p_id,state);
  return p_id;
end;
$$;

create function public.cfa_claim_publishing(p_resume uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public.publishing_jobs%rowtype; attempt public.publishing_attempts%rowtype; token uuid:=gen_random_uuid();
begin
  select j.* into job from public.publishing_jobs j
    where j.authorized_at is not null and (
      (p_resume is null and j.status='scheduled' and j.scheduled_at<=now()) or
      (j.id=p_resume and j.status in ('validating','uploading','processing','reconciliation_required')))
    and not exists(select 1 from public.publishing_attempts a where a.job_id=j.id and a.leased_until>now())
    order by j.scheduled_at,j.id limit 1 for update of j skip locked;
  if not found then return null; end if;
  insert into public.publishing_attempts(job_id,lease,leased_until) values(job.id,token,now()+interval '5 minutes')
    on conflict(job_id) do update set lease=excluded.lease,leased_until=excluded.leased_until returning * into attempt;
  if job.status='scheduled' then
    update public.publishing_jobs set status='validating',executed_at=now(),attempt_count=attempt_count+1,updated_at=now() where id=job.id;
    insert into public.publishing_events(brand_id,publishing_job_id,event_type) values(job.brand_id,job.id,'claimed');
    job.status:='validating';
  end if;
  return jsonb_build_object('id',job.id,'brandId',job.brand_id,'accountId',job.social_account_id,'lease',token,
    'status',job.status,'postId',job.external_post_id,'uploadRef',attempt.upload_ref,'size',job.approved_size,
    'artifact',public.cfa_publishing_export(job.brand_id,job.approval_id),'settings',job.metadata);
end;
$$;

create function public.cfa_publishing_transition(p_job uuid,p_lease uuid,p_action text,p_value text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.publishing_jobs%rowtype; work public.publishing_attempts%rowtype; artifact jsonb;
  next_state text; flag text; confirmed text; provider public.publishing_provider_config%rowtype;
begin
  select * into job from public.publishing_jobs where id=p_job for update;
  select * into work from public.publishing_attempts where job_id=p_job for update;
  if job.id is null or work.job_id is null or p_lease is null or work.lease is distinct from p_lease or work.leased_until<=now()
    then raise exception 'Publishing lease unavailable' using errcode='42501'; end if;
  if p_action in ('begin','before_bytes') then
    if (p_action='begin' and job.status<>'validating') or
       (p_action='before_bytes' and (job.status not in ('uploading','reconciliation_required') or work.upload_ref is null))
      then raise exception 'Invalid publishing transition' using errcode='22023'; end if;
    perform 1 from public.review_requests r join public.review_decisions d on d.request_id=r.id and d.brand_id=r.brand_id
      where d.id=job.approval_id and r.brand_id=job.brand_id for share of r;
    artifact:=public.cfa_publishing_export(job.brand_id,job.approval_id);
    select * into provider from public.publishing_provider_config where platform='youtube';
    if artifact is null or job.metadata is distinct from artifact->'settings'
      or not public.cfa_publishing_role(job.brand_id,job.authorized_by)
      then next_state:='blocked_by_approval'; flag:='approval_changed';
    elsif not exists(select 1 from public.social_accounts s join public.social_credentials_refs c on c.social_account_id=s.id
      where s.id=job.social_account_id and s.brand_id=job.brand_id and s.platform='youtube' and s.connection_state='connected'
      and s.verified_at is not null and s.scopes @> array['https://www.googleapis.com/auth/youtube.upload','https://www.googleapis.com/auth/youtube.readonly'])
      or provider.readiness is null or provider.readiness not in ('development_testing','staging_verified','available')
      or ((provider.readiness<>'available' or provider.private_only) and job.metadata->>'privacy'<>'private')
      then next_state:='blocked_by_authentication'; flag:='connection_unavailable';
    elsif p_action='before_bytes' then return true;
    else next_state:='uploading'; end if;

    if flag is not null and job.status in ('uploading','reconciliation_required') then next_state:='reconciliation_required'; end if;
  elsif p_action='session' and job.status='uploading' and work.upload_ref is null and length(p_value) between 20 and 16000 then
    update public.publishing_attempts set upload_ref=p_value where job_id=p_job;
    insert into public.publishing_events(brand_id,publishing_job_id,event_type) values(job.brand_id,p_job,'upload_session_saved');
    return true;
  elsif p_action='accepted' and job.status in ('uploading','reconciliation_required') and work.upload_ref is not null
    and p_value ~ '^[A-Za-z0-9_-]{11}$' and (job.external_post_id is null or job.external_post_id=p_value) then
    next_state:='processing'; confirmed:=p_value;
  elsif p_action='confirmed' and job.status in ('processing','reconciliation_required') and job.external_post_id is not null
    and p_value=job.metadata->>'privacy' then
    next_state:=case when p_value='private' then 'private_confirmed' else 'published' end;
  elsif p_action='wait' and job.status in ('processing','reconciliation_required','uploading') then
    update public.publishing_attempts set leased_until=now() where job_id=p_job;
    return true;
  elsif p_action='hold' and job.status in ('validating','uploading','processing','reconciliation_required')
    and p_value in ('ambiguous','rate_limited','session_unavailable','provider_failed','connection_unavailable',
      'approval_changed','artifact_unavailable','checksum_mismatch','unsupported_media') then
    next_state:=case when job.status='validating' and p_value='connection_unavailable' then 'blocked_by_authentication'
      when job.status='validating' and p_value in ('checksum_mismatch','unsupported_media','artifact_unavailable') then 'failed'
      else 'reconciliation_required' end;
    flag:=p_value;
  else raise exception 'Invalid publishing transition' using errcode='22023'; end if;

  update public.publishing_jobs set status=next_state,updated_at=now(),failure_code=flag,
    external_post_id=coalesce(confirmed,external_post_id),
    platform_confirmed_at=case when next_state in ('published','private_confirmed') then now() else platform_confirmed_at end,
    published_url=case when next_state in ('published','private_confirmed') then 'https://www.youtube.com/watch?v='||external_post_id else published_url end
    where id=p_job;
  if next_state='published' and job.planner_item_id is not null then
    update public.planner_items set status='published' where id=job.planner_item_id and brand_id=job.brand_id
      and project_id=(select project_id from public.exports where id=job.export_id and brand_id=job.brand_id);
  end if;
  if next_state not in ('uploading','processing') then
    update public.publishing_attempts set leased_until=now() where job_id=p_job;
  end if;
  insert into public.publishing_events(brand_id,publishing_job_id,event_type,safe_details)
    values(job.brand_id,p_job,next_state,jsonb_strip_nulls(jsonb_build_object('code',flag)));
  return flag is null;
end;
$$;

revoke all on function public.cfa_publishing_role(uuid,uuid),public.cfa_publishing_export(uuid,uuid),
  public.cfa_valid_youtube_metadata(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cfa_publishing_role(uuid,uuid) to service_role;
revoke all on function public.cfa_publishing_options(uuid),
  public.cfa_write_publishing(uuid,uuid,text,uuid,uuid,uuid,timestamptz,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cfa_publishing_options(uuid),
  public.cfa_write_publishing(uuid,uuid,text,uuid,uuid,uuid,timestamptz,text,boolean) to authenticated;
revoke all on function public.cfa_oauth_begin(uuid,uuid,uuid,text,text),public.cfa_oauth_consume(text),
  public.cfa_connect_youtube(uuid,uuid,uuid,text,text,text,text[],timestamptz,text),
  public.cfa_social_connection_update(uuid,uuid,uuid,text,text,text,timestamptz),
  public.cfa_claim_publishing(uuid),public.cfa_publishing_transition(uuid,uuid,text,text)
from public,anon,authenticated,service_role;
grant execute on function public.cfa_oauth_begin(uuid,uuid,uuid,text,text),public.cfa_oauth_consume(text),
  public.cfa_connect_youtube(uuid,uuid,uuid,text,text,text,text[],timestamptz,text),
  public.cfa_social_connection_update(uuid,uuid,uuid,text,text,text,timestamptz),
  public.cfa_claim_publishing(uuid),public.cfa_publishing_transition(uuid,uuid,text,text) to service_role;
commit;
