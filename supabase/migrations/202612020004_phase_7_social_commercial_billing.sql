begin;
alter table public.publishing_provider_config
 add column max_upload_bytes bigint not null default 8388608 check(max_upload_bytes between 1 and 67108864);
alter table public.publishing_attempts
 add column acknowledged_bytes bigint not null default 0 check(acknowledged_bytes>=0);

create function public.cfa_record_youtube_offset(p_job uuid,p_lease uuid,p_offset bigint)
returns void language plpgsql security definer set search_path='' as $$
declare j public.publishing_jobs%rowtype; a public.publishing_attempts%rowtype;
begin
 select * into j from public.publishing_jobs where id=p_job for update;
 select * into a from public.publishing_attempts where job_id=p_job for update;
 if a.lease is distinct from p_lease or p_lease is null or a.leased_until<=clock_timestamp()
  or a.upload_ref is null or j.status not in ('uploading','reconciliation_required') then
  raise exception 'Upload lease unavailable' using errcode='42501'; end if;
 if p_offset is null or p_offset<a.acknowledged_bytes or p_offset>=j.approved_size then
  raise exception 'Invalid upload acknowledgement' using errcode='22023'; end if;
 update public.publishing_attempts set acknowledged_bytes=p_offset where job_id=p_job;
 if p_offset>a.acknowledged_bytes then
  insert into public.publishing_events(brand_id,publishing_job_id,event_type,safe_details)
   values(j.brand_id,p_job,'upload_acknowledged',jsonb_build_object('bytes',p_offset,'total',j.approved_size));
 end if;
end;
$$;
revoke all on function public.cfa_record_youtube_offset(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.cfa_record_youtube_offset(uuid,uuid,bigint) to service_role;
create or replace function public.cfa_write_publishing(p_brand uuid,p_id uuid,p_action text,p_approval uuid default null,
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
  if state='scheduled' then
    perform pg_advisory_xact_lock(hashtextextended(p_account::text||':'||(artifact->>'exportId'),711));
    if exists(select 1 from public.publishing_jobs other where other.id<>p_id and other.brand_id=p_brand
      and other.social_account_id=p_account and other.export_id=(artifact->>'exportId')::uuid
      and other.metadata->>'privacy'=artifact#>>'{settings,privacy}'
      and other.status not in ('draft','cancelled','failed','blocked_by_approval','blocked_by_authentication')) then
      raise exception 'Export already scheduled or submitted for this destination' using errcode='23505';
    end if;
  end if;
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

create or replace function public.cfa_claim_publishing(p_resume uuid default null)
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
    'status',job.status,'postId',job.external_post_id,'uploadRef',attempt.upload_ref,'size',job.approved_size,'acknowledgedBytes',attempt.acknowledged_bytes,
    'artifact',public.cfa_publishing_export(job.brand_id,job.approval_id),'settings',job.metadata);
end;
$$;

create or replace function public.cfa_publishing_transition(p_job uuid,p_lease uuid,p_action text,p_value text default null)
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
    else
      perform pg_advisory_xact_lock(hashtextextended(job.social_account_id::text||':'||job.export_id::text,711));
      if exists(select 1 from public.publishing_jobs other
        where other.id<>job.id and other.brand_id=job.brand_id and other.social_account_id=job.social_account_id
          and other.export_id=job.export_id and other.metadata->>'privacy'=job.metadata->>'privacy'
          and other.status in ('uploading','processing','reconciliation_required','private_confirmed','published')) then
        next_state:='reconciliation_required'; flag:='duplicate_submission';
      else next_state:='uploading'; end if;
    end if;

    if flag is not null and job.status in ('uploading','reconciliation_required') then next_state:='reconciliation_required'; end if;
  elsif p_action='session' and job.status='uploading' and work.upload_ref is null and length(p_value) between 20 and 16000 then
    update public.publishing_attempts set upload_ref=p_value where job_id=p_job;
    insert into public.publishing_events(brand_id,publishing_job_id,event_type) values(job.brand_id,p_job,'upload_session_saved');
    return true;
  elsif p_action='accepted' and job.status in ('uploading','reconciliation_required') and work.upload_ref is not null
    and p_value ~ '^[A-Za-z0-9_-]{11}$' and (job.external_post_id is null or job.external_post_id=p_value) then
    update public.publishing_attempts set acknowledged_bytes=job.approved_size where job_id=p_job;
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


-- Subscription records are staging-only. No live activation column or key exists in this path.
create table public.billing_test_subscription_plans (
 catalog_id uuid primary key references public.billing_catalog(id),
 external_plan text not null unique check(external_plan ~ '^plan_[A-Za-z0-9]{5,40}$'),
 total_cycles integer not null check(total_cycles between 1 and 120),
 enabled boolean not null default false
);
create table public.billing_subscriptions (
 id uuid primary key,
 workspace_id uuid not null references public.workspaces(id),
 requested_by uuid not null references auth.users(id),
 catalog_id uuid not null references public.billing_catalog(id),
 mode text not null default 'test' check(mode='test'),
 external_plan text not null,
 total_cycles integer not null,
 amount_minor integer not null check(amount_minor>=100),
 currency text not null check(currency='INR'),
 credits numeric(20,6) not null check(credits>=0),
 external_subscription text unique check(external_subscription ~ '^sub_[A-Za-z0-9]{5,40}$'),
 state text not null default 'requested' check(state in ('requested','creating','created','authenticated','active','pending','halted',
   'cancelled','completed','expired','reconciliation_required')),
 authorization_url text,
 creating_at timestamptz,
 period_start timestamptz,
 period_end timestamptz,
 renewal_at timestamptz,
 last_verified_at timestamptz,
 created_at timestamptz not null default now(),
 check(period_start is null or period_end>period_start)
);
create unique index billing_subscription_one_active on public.billing_subscriptions(workspace_id)
 where state not in ('cancelled','completed','expired');
create table public.billing_subscription_cycles (
 subscription_id uuid not null references public.billing_subscriptions(id),
 period_start timestamptz not null,
 period_end timestamptz not null check(period_end>period_start),
 external_invoice text not null unique check(external_invoice ~ '^inv_[A-Za-z0-9]{5,40}$'),
 external_order text not null unique check(external_order ~ '^order_[A-Za-z0-9]{5,40}$'),
 external_payment text not null unique check(external_payment ~ '^pay_[A-Za-z0-9]{5,40}$'),
 amount_minor integer not null,
 currency text not null check(currency='INR'),
 credits numeric(20,6) not null,
 confirmed_at timestamptz not null default now(),
 primary key(subscription_id,period_start)
);
alter table public.billing_test_subscription_plans enable row level security;
alter table public.billing_subscriptions enable row level security;
alter table public.billing_subscription_cycles enable row level security;
revoke all on public.billing_test_subscription_plans,public.billing_subscriptions,public.billing_subscription_cycles
 from public,anon,authenticated,service_role;

create function public.cfa_test_subscription_request(p_workspace uuid,p_catalog uuid,p_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare terms public.billing_catalog%rowtype; mapping public.billing_test_subscription_plans%rowtype; existing public.billing_subscriptions%rowtype;
begin
 if not public.cfa_billing_role(p_workspace,auth.uid()) or not public.cfa_billing_test_access(p_workspace) then
   raise exception 'Test billing authority required' using errcode='42501'; end if;
 if p_id is null then raise exception 'Missing request id' using errcode='22023'; end if;
 perform 1 from public.workspaces where id=p_workspace for update;
 select * into existing from public.billing_subscriptions where id=p_id;
 if found then
  if existing.workspace_id=p_workspace and existing.catalog_id=p_catalog and existing.requested_by=auth.uid() then return p_id; end if;
  raise exception 'Subscription request already used' using errcode='23505';
 end if;
 select c.* into terms from public.cfa_billing_active_catalog() c where c.id=p_catalog and c.kind='plan'
  and c.state='offered' and c.cycle in ('monthly','annual') and c.amount_minor>=100 and c.currency='INR';
 select * into mapping from public.billing_test_subscription_plans where catalog_id=p_catalog and enabled;
 if terms.id is null or mapping.catalog_id is null then raise exception 'Test plan unavailable' using errcode='22023'; end if;
 insert into public.billing_subscriptions(id,workspace_id,requested_by,catalog_id,external_plan,total_cycles,amount_minor,currency,credits)
 values(p_id,p_workspace,auth.uid(),p_catalog,mapping.external_plan,mapping.total_cycles,terms.amount_minor,terms.currency,terms.credits);
 return p_id;
end;
$$;

create function public.cfa_test_subscription_work(p_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare row public.billing_subscriptions%rowtype; cycle text;
begin
 select * into row from public.billing_subscriptions where id=p_id and mode='test' for update;
 if not found or not public.cfa_billing_test_access(row.workspace_id) then return null; end if;
 select c.cycle into strict cycle from public.billing_catalog c where id=row.catalog_id;
 if p_action='create' then
  if row.state<>'requested' or not public.cfa_billing_role(row.workspace_id,row.requested_by)
   or not exists(select 1 from public.billing_test_subscription_plans p where p.catalog_id=row.catalog_id and p.enabled
     and p.external_plan=row.external_plan and p.total_cycles=row.total_cycles) then return null; end if;
  update public.billing_subscriptions set state='creating',creating_at=now() where id=p_id;
 elsif p_action='recover_bind' then
  if row.external_subscription is not null or row.state not in ('creating','reconciliation_required')
    or not public.cfa_billing_role(row.workspace_id,row.requested_by) then return null; end if;
 elsif p_action='reconcile' then
  if row.external_subscription is null then return null; end if;
 else raise exception 'Unknown subscription action' using errcode='22023'; end if;
 return to_jsonb(row)-'authorization_url'||jsonb_build_object('cycle',cycle);
end;
$$;

create function public.cfa_test_subscription_bind(p_id uuid,p_external text,p_plan text,p_url text)
returns void language plpgsql security definer set search_path='' as $$
declare row public.billing_subscriptions%rowtype;
begin
 select * into row from public.billing_subscriptions where id=p_id and mode='test' for update;
 if not found or row.state not in ('creating','reconciliation_required') or row.external_subscription is not null
  or not public.cfa_billing_test_access(row.workspace_id) or not public.cfa_billing_role(row.workspace_id,row.requested_by)
  or row.external_plan is distinct from p_plan or coalesce(p_external,'') !~ '^sub_[A-Za-z0-9]{5,40}$'
  or (p_url is not null and p_url !~ '^https://rzp\.io/[A-Za-z0-9/_-]{1,100}$')
  then raise exception 'Subscription binding unavailable' using errcode='22023'; end if;
 update public.billing_subscriptions set external_subscription=p_external,state='created',authorization_url=p_url where id=p_id;
end;
$$;

create function public.cfa_test_subscription_status(p_id uuid,p_external text,p_plan text,p_state text,
 p_start timestamptz,p_end timestamptz,p_renewal timestamptz,p_observed timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare row public.billing_subscriptions%rowtype;
begin
 select * into row from public.billing_subscriptions where id=p_id and mode='test' for update;
 if not found or not public.cfa_billing_test_access(row.workspace_id) or row.external_subscription is distinct from p_external
   or p_external is null or row.external_plan is distinct from p_plan
   or coalesce(p_state,'') not in ('created','authenticated','active','pending','halted','cancelled','completed','expired')
   or (p_start is null)<>(p_end is null) or (p_start is not null and p_end<=p_start)
   or p_observed is null or p_observed>clock_timestamp()+interval '1 minute'
   then raise exception 'Invalid subscription observation' using errcode='22023'; end if;
 if row.last_verified_at is not null and p_observed<=row.last_verified_at then return false; end if;
 if row.state in ('cancelled','completed','expired') and row.state<>p_state then return false; end if;
 update public.billing_subscriptions set state=p_state,period_start=p_start,period_end=p_end,renewal_at=p_renewal,
  last_verified_at=p_observed,authorization_url=case when p_state='created' then authorization_url end where id=p_id;
 return true;
end;
$$;

create function public.cfa_test_subscription_fulfill(p_id uuid,p_external text,p_plan text,p_invoice text,p_order text,
 p_payment text,p_amount integer,p_currency text,p_start timestamptz,p_end timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare row public.billing_subscriptions%rowtype; existing public.billing_subscription_cycles%rowtype; wallet uuid;
begin
 select * into row from public.billing_subscriptions where id=p_id and mode='test' for update;
 if not found or not public.cfa_billing_test_access(row.workspace_id) or row.external_subscription is distinct from p_external
   or p_external is null or row.external_plan is distinct from p_plan or row.amount_minor is distinct from p_amount
   or row.currency is distinct from p_currency or row.last_verified_at is null
   or p_start is null or p_end is null or p_end<=p_start or p_start>clock_timestamp()+interval '1 minute'
   or coalesce(p_invoice,'') !~ '^inv_[A-Za-z0-9]{5,40}$' or coalesce(p_order,'') !~ '^order_[A-Za-z0-9]{5,40}$'
   or coalesce(p_payment,'') !~ '^pay_[A-Za-z0-9]{5,40}$' then
   raise exception 'Verified recurring payment unavailable' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_order,714));
 select * into existing from public.billing_subscription_cycles where external_payment=p_payment or external_invoice=p_invoice;
 if found then
  if existing.subscription_id=p_id and existing.period_start=p_start and existing.period_end=p_end and existing.external_payment=p_payment
   and existing.external_invoice=p_invoice and existing.external_order=p_order then return false; end if;
  raise exception 'Recurring fulfillment conflict' using errcode='23505';
 end if;
 if exists(select 1 from public.billing_subscription_cycles where subscription_id=p_id
   and period_start<p_end and period_end>p_start)
   or exists(select 1 from public.billing_orders o where o.provider_payment_id=p_payment or o.provider_order_id=p_order)
  then raise exception 'Conflicting or overlapping payment' using errcode='23505'; end if;
 select id into strict wallet from public.credit_accounts where workspace_id=row.workspace_id for update;
 insert into public.billing_subscription_cycles(subscription_id,period_start,period_end,external_invoice,external_order,
   external_payment,amount_minor,currency,credits)
 values(p_id,p_start,p_end,p_invoice,p_order,p_payment,p_amount,p_currency,row.credits);
 if row.credits>0 then
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
   values(wallet,'purchase',row.credits,0,'billing:test:subscription:'||p_payment,p_id::text);
 end if;
 return true;
end;
$$;

create function public.cfa_test_subscription_entitled(p_workspace uuid,p_feature text)
returns boolean language sql stable security definer set search_path='' as $$
 select p_feature='extendedYouTubeTestUpload' and public.cfa_billing_test_access(p_workspace) and exists(
  select 1 from public.billing_subscriptions s join public.billing_catalog c on c.id=s.catalog_id
  join public.billing_subscription_cycles r on r.subscription_id=s.id and r.period_start=s.period_start and r.period_end=s.period_end
  where s.workspace_id=p_workspace and s.mode='test' and s.state='active' and now()>=r.period_start and now()<r.period_end
   and c.entitlements->p_feature='true'::jsonb);
$$;

create function public.cfa_test_subscription_overview(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_billing_role(p_workspace,auth.uid()) then raise exception 'Billing authority required' using errcode='42501'; end if;
 return jsonb_build_object('plans',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'version',c.version,
   'cycle',c.cycle,'amount',c.amount_minor,'credits',c.credits,'cycles',p.total_cycles) order by c.name,c.id)
  from public.cfa_billing_active_catalog() c join public.billing_test_subscription_plans p on p.catalog_id=c.id
  where public.cfa_billing_test_access(p_workspace) and p.enabled and c.kind='plan' and c.amount_minor>=100),'[]'::jsonb),
  'subscription',(select jsonb_build_object('id',s.id,'plan',c.name,'version',c.version,'cycle',c.cycle,'state',s.state,
    'periodStart',s.period_start,'periodEnd',s.period_end,'renewal',s.renewal_at,'verified',s.last_verified_at,
    'confirmedCycles',(select count(*) from public.billing_subscription_cycles r where r.subscription_id=s.id),
    'authorization',case when s.requested_by=auth.uid() and public.cfa_billing_test_access(p_workspace) then s.authorization_url end)
   from public.billing_subscriptions s join public.billing_catalog c on c.id=s.catalog_id
   where s.workspace_id=p_workspace order by s.created_at desc,s.id limit 1),
  'extendedYouTube',public.cfa_test_subscription_entitled(p_workspace,'extendedYouTubeTestUpload'));
end;
$$;

create function public.cfa_test_subscription_hold(p_id uuid)
returns void language sql security definer set search_path='' as $$
 update public.billing_subscriptions set state='reconciliation_required' where id=p_id and mode='test' and state='creating';
$$;
create function public.cfa_test_subscription_lookup(p_external text)
returns uuid language sql stable security definer set search_path='' as $$
 select id from public.billing_subscriptions where external_subscription=p_external and mode='test'
 and public.cfa_billing_test_access(workspace_id);
$$;

alter table public.billing_webhooks add column provider_subscription_id text
 check(provider_subscription_id ~ '^sub_[A-Za-z0-9]{5,40}$');
alter table public.billing_webhooks drop constraint billing_webhooks_check;
alter table public.billing_webhooks add check(provider_order_id is not null or provider_payment_id is not null or provider_subscription_id is not null);
create function public.cfa_test_subscription_ingest(p_event text,p_hash text,p_type text,p_subscription text,p_payment text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare known public.billing_webhooks%rowtype;
begin
 if coalesce(p_event,'') !~ '^[A-Za-z0-9_:-]{4,150}$' or coalesce(p_hash,'') !~ '^[0-9a-f]{64}$'
  or coalesce(p_type,'') not in ('subscription.authenticated','subscription.activated','subscription.charged','subscription.completed',
    'subscription.pending','subscription.halted','subscription.cancelled')
  or coalesce(p_subscription,'') !~ '^sub_[A-Za-z0-9]{5,40}$'
  or (p_payment is not null and p_payment !~ '^pay_[A-Za-z0-9]{5,40}$')
  or (p_type='subscription.charged' and p_payment is null)
  then raise exception 'Invalid recurring event' using errcode='22023'; end if;
 insert into public.billing_webhooks(event_id,body_hash,event_type,provider_subscription_id,provider_payment_id)
 values(p_event,p_hash,p_type,p_subscription,p_payment) on conflict do nothing;
 select * into known from public.billing_webhooks where event_id=p_event;
 if found then return known.body_hash=p_hash; end if;
 return exists(select 1 from public.billing_webhooks where body_hash=p_hash);
end;
$$;

revoke all on function public.cfa_test_subscription_request(uuid,uuid,uuid),
 public.cfa_test_subscription_work(uuid,text),public.cfa_test_subscription_bind(uuid,text,text,text),
 public.cfa_test_subscription_status(uuid,text,text,text,timestamptz,timestamptz,timestamptz,timestamptz),
 public.cfa_test_subscription_fulfill(uuid,text,text,text,text,text,integer,text,timestamptz,timestamptz),
 public.cfa_test_subscription_entitled(uuid,text),public.cfa_test_subscription_overview(uuid),
 public.cfa_test_subscription_hold(uuid),public.cfa_test_subscription_lookup(text),
 public.cfa_test_subscription_ingest(text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cfa_test_subscription_request(uuid,uuid,uuid),
 public.cfa_test_subscription_overview(uuid) to authenticated;
grant execute on function public.cfa_test_subscription_work(uuid,text),public.cfa_test_subscription_bind(uuid,text,text,text),
 public.cfa_test_subscription_status(uuid,text,text,text,timestamptz,timestamptz,timestamptz,timestamptz),
 public.cfa_test_subscription_fulfill(uuid,text,text,text,text,text,integer,text,timestamptz,timestamptz),
 public.cfa_test_subscription_hold(uuid),public.cfa_test_subscription_lookup(text),
 public.cfa_test_subscription_ingest(text,text,text,text,text) to service_role;
create or replace function public.cfa_publishing_export(p_brand uuid,p_approval uuid)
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
    and v.verified_at is not null and v.mime_type='video/mp4' and v.size_bytes between 1 and coalesce((select max_upload_bytes from public.publishing_provider_config where platform='youtube'),8388608)
    and (v.size_bytes<=8388608 or (v.metadata->>'verification'='decoded' and r.reviewed_metadata#>>'{submitted,youtube,privacy}'='private'
      and public.cfa_test_subscription_entitled((select workspace_id from public.brands where id=e.brand_id),'extendedYouTubeTestUpload')))
    and public.cfa_valid_youtube_metadata(r.reviewed_metadata#>'{submitted,youtube}');
$$;


create or replace function public.cfa_billing_fulfill(p_id uuid,p_order text,p_payment text,p_amount int,p_currency text,p_state text)
returns text language plpgsql security definer set search_path='' as $$
declare purchase public.billing_orders%rowtype; wallet uuid;
begin
  select * into purchase from public.billing_orders where id=p_id for update;
  if not found or coalesce(p_payment,'') !~ '^pay_[A-Za-z0-9]{5,40}$' or purchase.provider_order_id is null
    or purchase.provider_order_id is distinct from p_order then raise exception 'Invalid payment association' using errcode='22023'; end if;
  if purchase.amount_minor is distinct from p_amount or purchase.currency is distinct from p_currency then
    perform public.cfa_billing_hold(p_id,'amount_or_currency'); return 'reconciliation_required';
  end if;
  if purchase.verified_at is not null then
    if purchase.provider_payment_id is distinct from p_payment and p_state='captured' then
      perform public.cfa_billing_hold(p_id,'association_mismatch'); return 'refund_review';
    end if;
    return purchase.state;
  end if;
  if purchase.issue='dispute' then return purchase.state; end if;
  if p_state='failed' then
    if purchase.state in ('awaiting_payment','payment_failed') then
      update public.billing_orders set state='payment_failed',updated_at=now() where id=p_id;
    end if;
    return 'payment_failed';
  end if;
  if p_state not in ('captured','refunded') or p_state is null then return 'awaiting_payment'; end if;
  if p_state='refunded' then
    perform public.cfa_billing_hold(p_id,'association_mismatch');
    return 'reconciliation_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_order,714));
  if exists(select 1 from public.billing_subscription_cycles where external_payment=p_payment or external_order=p_order) then
    perform public.cfa_billing_hold(p_id,'association_mismatch'); return 'reconciliation_required';
  end if;
  select id into strict wallet from public.credit_accounts where workspace_id=purchase.workspace_id for update;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(wallet,'purchase',purchase.credits,0,'billing:test:purchase:'||p_id,p_id::text);
  update public.billing_orders set state='verified',provider_payment_id=p_payment,verified_at=now(),issue=null,updated_at=now() where id=p_id;
  return 'verified';
end $$;

create function public.cfa_youtube_upload_progress(p_brand uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(items.id,items.bytes),'{}'::jsonb) from (
  select j.id,a.acknowledged_bytes as bytes from public.publishing_jobs j
   join public.publishing_attempts a on a.job_id=j.id
  where j.brand_id=p_brand and public.cfa_can_read_brand(p_brand)
  order by j.updated_at desc,j.id limit 100
 ) items;
$$;
revoke all on function public.cfa_youtube_upload_progress(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_youtube_upload_progress(uuid) to authenticated;
create or replace function public.cfa_billing_recover()
returns integer language plpgsql security definer set search_path='' as $$
declare recovered integer;
begin
  update public.billing_webhooks set state=case when attempts<5 then 'queued' else 'review' end,
    lease=null,leased_until=null,due_at=now()+make_interval(mins=>attempts*5) where state='running' and leased_until<=now();
  get diagnostics recovered=row_count;
  update public.billing_orders set state='reconciliation_required',issue='creation_uncertain',updated_at=now()
    where state='creating' and updated_at<now()-interval '3 minutes';
  update public.billing_subscriptions set state='reconciliation_required'
    where state='creating' and creating_at<now()-interval '3 minutes';
  return recovered;
end $$;

commit;
