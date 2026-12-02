begin;
create table public.analytics_provider_config (
  platform text primary key check(platform='youtube'),
  readiness text not null check(readiness in ('development_testing','staging_verified','available')),
  refresh_minutes integer not null default 1440 check(refresh_minutes between 60 and 1440)
);
alter table public.analytics_provider_config enable row level security;
revoke all on public.analytics_provider_config from anon,authenticated,service_role,public;
grant select on public.analytics_provider_config to authenticated,service_role;
create policy analytics_provider_read on public.analytics_provider_config for select to authenticated using(true);

create table public.analytics_sync_jobs (
  id uuid primary key default gen_random_uuid(), brand_id uuid not null, account_id uuid not null,
  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  state text not null default 'queued' check(state in ('queued','running','retry_scheduled','completed','partial','failed','cancelled')),
  attempts int not null default 0 check(attempts between 0 and 3),
  due_at timestamptz not null default now(), lease uuid, leased_until timestamptz,
  cursor_at timestamptz, cursor_id uuid,
  error_code text, successful int not null default 0, skipped int not null default 0,
  unique(brand_id,id),
  foreign key(brand_id,account_id) references public.social_accounts(brand_id,id)
);
create unique index analytics_single_active on public.analytics_sync_jobs(account_id) where state in ('queued','running','retry_scheduled');
create index analytics_due on public.analytics_sync_jobs(due_at) where state in ('queued','retry_scheduled');
create index analytics_account_history on public.analytics_sync_jobs(brand_id,account_id,created_at desc);
alter table public.analytics_sync_jobs enable row level security;
revoke all on public.analytics_sync_jobs from anon,authenticated,service_role,public;
grant select(id,brand_id,account_id,created_at,updated_at,state,attempts,due_at,error_code,successful,skipped)
  on public.analytics_sync_jobs to authenticated,service_role;
create policy analytics_jobs_read on public.analytics_sync_jobs for select to authenticated using(public.cfa_can_read_brand(brand_id));

create table public.analytics_sync_events (
  id bigint generated always as identity primary key,
  brand_id uuid not null, sync_job_id uuid not null,
  created_at timestamptz not null default now(), state text not null,
  attempt integer not null, error_code text,
  foreign key(brand_id,sync_job_id) references public.analytics_sync_jobs(brand_id,id)
);
alter table public.analytics_sync_events enable row level security;
revoke all on public.analytics_sync_events from public,anon,authenticated,service_role;
grant select on public.analytics_sync_events to authenticated;
create policy analytics_sync_events_read on public.analytics_sync_events for select to authenticated
  using(public.cfa_can_read_brand(brand_id));
create index analytics_sync_event_job on public.analytics_sync_events(brand_id,sync_job_id,id desc);
create function public.cfa_analytics_audit_sync()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or old.state is distinct from new.state then
    insert into public.analytics_sync_events(brand_id,sync_job_id,state,attempt,error_code)
      values(new.brand_id,new.id,new.state,new.attempts,new.error_code);
  end if;
  return new;
end $$;
revoke all on function public.cfa_analytics_audit_sync() from public,anon,authenticated,service_role;
create trigger cfa_analytics_audit_sync after insert or update of state on public.analytics_sync_jobs
  for each row execute function public.cfa_analytics_audit_sync();

create function public.cfa_analytics_scope(p_scopes text[])
returns boolean language sql immutable set search_path='' as $$
  select coalesce(p_scopes @> array['https://www.googleapis.com/auth/yt-analytics.readonly'],false)
$$;
create function public.cfa_analytics_authorized(p_brand uuid,p_account uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.social_accounts a join public.social_credentials_refs c on c.social_account_id=a.id
    join public.brands b on b.id=a.brand_id and b.archived_at is null
    where a.id=p_account and a.brand_id=p_brand and a.platform='youtube' and a.connection_state='connected'
      and a.verified_at is not null and public.cfa_analytics_scope(a.scopes))
$$;

alter table public.publishing_jobs add column analytics_hidden_at timestamptz;
alter table public.analytics_measurements add column sync_job_id uuid,
  add constraint analytics_scoped_sync_fk foreign key(brand_id,sync_job_id) references public.analytics_sync_jobs(brand_id,id);
create index analytics_published_reporting on public.analytics_measurements(brand_id,period_start,publishing_job_id) where sync_job_id is not null;
create index analytics_retention on public.analytics_measurements(retrieved_at) where sync_job_id is not null;
revoke insert,update,delete,truncate on public.analytics_measurements from public,anon,authenticated,service_role;
drop policy analytics_measurements_read on public.analytics_measurements;
-- Row reads are intentionally mediated by the scoped content RPCs.
revoke select on public.analytics_measurements from public,anon,authenticated,service_role;

create function public.cfa_analytics_publication(p_job uuid,p_brand uuid,p_account uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.publishing_jobs j where j.id=p_job and j.brand_id=p_brand and j.social_account_id=p_account
    and j.status='published' and j.platform_confirmed_at is not null
    and j.external_post_id ~ '^[A-Za-z0-9_-]{11}$'
    and j.metadata->>'privacy' in ('public','unlisted'))
$$;

create function public.cfa_analytics_request(p_brand uuid,p_account uuid,p_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.analytics_sync_jobs%rowtype;
begin
  if not public.cfa_publishing_role(p_brand,auth.uid()) then raise exception 'Active brand publisher required' using errcode='42501'; end if;
  if p_id is null or not public.cfa_analytics_authorized(p_brand,p_account) or
    not exists(select 1 from public.analytics_provider_config where platform='youtube')
    then raise exception 'Analytics configuration or separate consent is required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_account::text,53));
  select * into prior from public.analytics_sync_jobs where id=p_id and brand_id=p_brand and account_id=p_account;
  if found then return prior.id; end if;
  select * into prior from public.analytics_sync_jobs where brand_id=p_brand and account_id=p_account order by created_at desc limit 1;
  if found and prior.state in ('queued','running','retry_scheduled') then return prior.id; end if;
  if found and prior.created_at>now()-make_interval(mins=>(select refresh_minutes from public.analytics_provider_config where platform='youtube'))
    then raise exception 'Refresh interval has not elapsed' using errcode='54000'; end if;
  insert into public.analytics_sync_jobs(id,brand_id,account_id,requested_by) values(p_id,p_brand,p_account,auth.uid());
  return p_id;
end $$;

create function public.cfa_analytics_claim()
returns jsonb language plpgsql security definer set search_path='' as $$
declare work public.analytics_sync_jobs%rowtype;
begin
  select j.* into work from public.analytics_sync_jobs j where j.state in ('queued','retry_scheduled') and j.due_at<=now()
    and j.attempts<3 and public.cfa_publishing_role(j.brand_id,j.requested_by)
    and public.cfa_analytics_authorized(j.brand_id,j.account_id)
    and exists(select 1 from public.analytics_provider_config where platform='youtube')
    order by j.due_at,j.id limit 1 for update of j skip locked;
  if not found then return null; end if;
  update public.analytics_sync_jobs set state='running',attempts=attempts+1,lease=gen_random_uuid(),leased_until=now()+interval '4 minutes',
    updated_at=now() where id=work.id returning * into work;
  return jsonb_build_object('id',work.id,'brand',work.brand_id,'account',work.account_id,'lease',work.lease);
end $$;

create function public.cfa_analytics_batch(p_id uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare work public.analytics_sync_jobs%rowtype; rows jsonb; first_day date;
begin
  select * into work from public.analytics_sync_jobs where id=p_id and state='running' and lease=p_lease
    and leased_until>clock_timestamp() for update;
  if not found or not public.cfa_analytics_authorized(work.brand_id,work.account_id)
    or not public.cfa_publishing_role(work.brand_id,work.requested_by)
    or not exists(select 1 from public.analytics_provider_config where platform='youtube')
    then raise exception 'Analytics lease or authorization unavailable' using errcode='42501'; end if;
  first_day:=(work.created_at at time zone 'America/Los_Angeles')::date -
    case when exists(select 1 from public.analytics_sync_jobs old where old.account_id=work.account_id and old.state in ('completed','partial')
      and old.successful>0 and old.updated_at>now()-interval '7 days') then 7 else 28 end;
  select coalesce(jsonb_agg(to_jsonb(selected) order by selected.confirmed,selected.id),'[]') into rows from (
    select j.id,j.platform_confirmed_at as confirmed,j.external_post_id as video,
      greatest(first_day,(j.platform_confirmed_at at time zone 'America/Los_Angeles')::date) as start,
      (work.created_at at time zone 'America/Los_Angeles')::date-1 as finish
    from public.publishing_jobs j
    where j.brand_id=work.brand_id and j.social_account_id=work.account_id
      and public.cfa_analytics_publication(j.id,j.brand_id,j.social_account_id)
      and (work.cursor_at is null or (j.platform_confirmed_at,j.id)>(work.cursor_at,work.cursor_id))
      and j.platform_confirmed_at<work.created_at
    order by j.platform_confirmed_at,j.id limit 1
  ) selected;
  return rows;
end $$;

create function public.cfa_analytics_metric_unit(p_metric text)
returns text language sql immutable set search_path='' as $$
  select case p_metric when 'watch_minutes' then 'minutes' when 'average_view_seconds' then 'seconds'
    when 'views' then 'count' when 'likes' then 'count' when 'comments' then 'count'
    when 'shares' then 'count' when 'subscribers_gained' then 'count' when 'subscribers_lost' then 'count' end
$$;

create function public.cfa_analytics_record(p_id uuid,p_lease uuid,p_publication uuid,p_rows jsonb,p_action text,p_cumulative jsonb default null)
returns text language plpgsql security definer set search_path='' as $$
declare work public.analytics_sync_jobs%rowtype; item jsonb; point jsonb; report_day date; metric_key text; amount numeric; metric_unit text; result text;
  next_row jsonb;
begin
  select * into work from public.analytics_sync_jobs where id=p_id and state='running' and lease=p_lease
    and leased_until>clock_timestamp() for update;
  if not found then raise exception 'Analytics lease unavailable' using errcode='42501'; end if;
  next_row:=public.cfa_analytics_batch(p_id,p_lease)->0;
  if p_action='complete' and next_row is null and p_publication is null then
    result:=case when work.skipped>0 then 'partial' else 'completed' end;
    update public.analytics_sync_jobs set state=result,lease=null,leased_until=null,updated_at=now(),
      error_code=case when work.skipped>0 then 'invalid_report' end where id=p_id;
    return result;
  end if;
  if coalesce(p_action,'') not in ('record','skip','non_public') or p_publication is null or next_row is null
     or next_row->>'id' is distinct from p_publication::text then raise exception 'Invalid analytics transition' using errcode='22023'; end if;
  if p_action='non_public' then
    update public.publishing_jobs set analytics_hidden_at=now() where id=p_publication and brand_id=work.brand_id;
    perform public.cfa_analytics_purge_snapshots(work.account_id);
    delete from public.analytics_measurements where publishing_job_id=p_publication and brand_id=work.brand_id and sync_job_id is not null;
  elsif p_action='record' then
    update public.publishing_jobs set analytics_hidden_at=null where id=p_publication and brand_id=work.brand_id and analytics_hidden_at is not null;
    if jsonb_typeof(p_rows) is distinct from 'array' or length(p_rows::text)>85000 or jsonb_array_length(p_rows)>300
      then raise exception 'Invalid measurement batch' using errcode='22023'; end if;
    if p_cumulative is not null then
      if jsonb_typeof(p_cumulative)<>'object' or length(p_cumulative::text)>300 then
        raise exception 'Invalid cumulative snapshot' using errcode='22023'; end if;
      report_day:=(now() at time zone 'America/Los_Angeles')::date;
      delete from public.analytics_measurements where brand_id=work.brand_id and publishing_job_id=p_publication
        and source='youtube_data_cumulative_v1';
      for metric_key,point in select key,value from jsonb_each(p_cumulative) loop
        if metric_key not in ('views','likes','comments') or jsonb_typeof(point)<>'number' then
          raise exception 'Unsupported cumulative metric' using errcode='22023'; end if;
        amount:=(point#>>'{}')::numeric;
        if amount<0 or amount>9007199254740991 or trunc(amount)<>amount then
          raise exception 'Invalid cumulative value' using errcode='22023'; end if;
        insert into public.analytics_measurements(brand_id,publishing_job_id,metric,value,unit,period_start,period_end,source,retrieved_at,sync_job_id)
          values(work.brand_id,p_publication,metric_key,amount,'count',report_day::timestamp at time zone 'America/Los_Angeles',
            (report_day+1)::timestamp at time zone 'America/Los_Angeles','youtube_data_cumulative_v1',now(),p_id);
      end loop;
    end if;
    for item in select value from jsonb_array_elements(p_rows) loop
      if jsonb_typeof(item) is distinct from 'object' or coalesce(item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or jsonb_typeof(item->'metrics') is distinct from 'object' then raise exception 'Invalid metric shape' using errcode='22023'; end if;
      report_day:=(item->>'date')::date;
      if report_day<(next_row->>'start')::date or report_day>(next_row->>'finish')::date then raise exception 'Measurement outside report' using errcode='22023'; end if;
      delete from public.analytics_measurements old where old.brand_id=work.brand_id and old.publishing_job_id=p_publication
        and old.source='youtube_analytics_daily_v1' and old.period_start=report_day::timestamp at time zone 'America/Los_Angeles'
        and not ((item->'metrics') ? old.metric);
      for metric_key,point in select key,value from jsonb_each(item->'metrics') loop
        metric_unit:=public.cfa_analytics_metric_unit(metric_key);
        if metric_unit is null or jsonb_typeof(point) is distinct from 'number' then raise exception 'Unsupported metric' using errcode='22023'; end if;
        amount:=(point#>>'{}')::numeric;
        if amount<0 or amount>9007199254740991 or (metric_unit='count' and trunc(amount)<>amount)
          then raise exception 'Invalid provider value' using errcode='22023'; end if;
        insert into public.analytics_measurements(brand_id,publishing_job_id,metric,value,unit,period_start,period_end,source,retrieved_at,sync_job_id)
          values(work.brand_id,p_publication,metric_key,amount,metric_unit,report_day::timestamp at time zone 'America/Los_Angeles',
            (report_day+1)::timestamp at time zone 'America/Los_Angeles','youtube_analytics_daily_v1',now(),p_id)
          on conflict(publishing_job_id,metric,period_start,period_end,source) do update
            set value=excluded.value,retrieved_at=excluded.retrieved_at,sync_job_id=excluded.sync_job_id
            where analytics_measurements.retrieved_at<=excluded.retrieved_at;
      end loop;
    end loop;
  end if;
  update public.analytics_sync_jobs set cursor_at=(next_row->>'confirmed')::timestamptz,cursor_id=p_publication,
    successful=successful+case when p_action='record' and p_rows<>'[]'::jsonb then 1 else 0 end,
    skipped=skipped+case when p_action='skip' then 1 else 0 end, updated_at=now()
  where id=p_id;
  return 'running';
end $$;

create function public.cfa_analytics_fail(p_id uuid,p_lease uuid,p_code text,p_action text)
returns text language plpgsql security definer set search_path='' as $$
declare work public.analytics_sync_jobs%rowtype; result text;
begin
  select * into work from public.analytics_sync_jobs where id=p_id and state='running' and lease=p_lease
    and leased_until>clock_timestamp() for update;
  if not found then raise exception 'Analytics lease unavailable' using errcode='42501'; end if;
  if p_action='yield' then
    update public.analytics_sync_jobs set state='queued',lease=null,leased_until=null,attempts=attempts-1,updated_at=now()
      where id=p_id;
    return 'queued';
  end if;
  if p_action is distinct from 'fail' or coalesce(p_code,'') not in ('rate_limited','transient','permission_required','invalid_report','authorization_changed')
    then raise exception 'Invalid analytics failure' using errcode='22023'; end if;
  result:=case when p_code in ('rate_limited','transient') and work.attempts<3 then 'retry_scheduled'
    when work.successful>0 then 'partial' else 'failed' end;
  update public.analytics_sync_jobs set state=result,error_code=p_code,lease=null,leased_until=null,
    due_at=now()+make_interval(mins=>5*work.attempts),updated_at=now() where id=p_id;
  return result;
end $$;

create function public.cfa_analytics_recover()
returns integer language plpgsql security definer set search_path='' as $$
declare count_recovered integer;
begin
  update public.analytics_sync_jobs j set state='cancelled',lease=null,leased_until=null,error_code='authorization_changed',updated_at=now()
    where j.state in ('queued','running','retry_scheduled') and (not public.cfa_analytics_authorized(j.brand_id,j.account_id)
       or not public.cfa_publishing_role(j.brand_id,j.requested_by));
  update public.analytics_sync_jobs set state=case when attempts<3 then 'retry_scheduled' when successful>0 then 'partial' else 'failed' end,
    due_at=now()+make_interval(mins=>5*attempts),lease=null,leased_until=null,error_code='lease_expired',updated_at=now()
    where state='running' and leased_until<=now();
  get diagnostics count_recovered=row_count;
  delete from public.analytics_measurements where sync_job_id is not null and retrieved_at<=now()-interval '30 days';
  perform public.cfa_analytics_purge_snapshots(null);
  return count_recovered;
end $$;

create function public.cfa_analytics_disconnect()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.connection_state='connected' and new.connection_state<>'connected'
    or (public.cfa_analytics_scope(old.scopes) and not public.cfa_analytics_scope(new.scopes)) then
    delete from public.analytics_measurements m using public.publishing_jobs j
      where j.social_account_id=new.id and j.brand_id=new.brand_id and m.brand_id=j.brand_id and m.publishing_job_id=j.id and m.sync_job_id is not null;
    perform public.cfa_analytics_purge_snapshots(new.id);
    update public.analytics_sync_jobs set state='cancelled',error_code='authorization_changed',lease=null,leased_until=null,updated_at=now()
      where account_id=new.id and brand_id=new.brand_id and state in ('queued','running','retry_scheduled');
  end if;
  return new;
end $$;
create trigger cfa_analytics_disconnect after update of connection_state,scopes on public.social_accounts
  for each row execute function public.cfa_analytics_disconnect();

create function public.cfa_analytics_remove(p_brand uuid,p_account uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if not public.cfa_publishing_role(p_brand,auth.uid()) then raise exception 'Active brand publisher required' using errcode='42501'; end if;
  update public.social_accounts set scopes=array_remove(scopes,'https://www.googleapis.com/auth/yt-analytics.readonly')
    where brand_id=p_brand and id=p_account and platform='youtube';
  if not found then raise exception 'Analytics account unavailable' using errcode='22023'; end if;
  return p_account;
end $$;
revoke all on function public.cfa_analytics_remove(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_analytics_remove(uuid,uuid) to authenticated;

create function public.cfa_analytics_report(p_brand uuid,p_start date,p_end date,p_account uuid default null,p_publication uuid default null,
  p_project uuid default null,p_campaign uuid default null,p_format text default null,p_language text default null,
  p_query text default null,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if not public.cfa_can_read_brand(p_brand) then raise exception 'Analytics access required' using errcode='42501'; end if;
  if p_start is null or p_end is null or p_end<p_start or p_end-p_start>=90 or
    p_end>=(now() at time zone 'America/Los_Angeles')::date or p_offset is null or p_offset<0 or p_offset>10000
    or length(coalesce(p_query,''))>100 then raise exception 'Invalid period or page' using errcode='22023'; end if;
  with filtered as (
    select j.id,j.external_post_id as video,j.metadata->>'title' as title,j.social_account_id as account,
      a.display_name as channel,j.platform_confirmed_at as confirmed,e.project_id as project,p.name as project_name,
      p.content_type as format,p.brief->>'language' as language,pi.campaign_id as campaign,c.name as campaign_name,
      e.id as export_id,e.output_version_id as asset_version
    from public.publishing_jobs j join public.social_accounts a on a.id=j.social_account_id and a.brand_id=j.brand_id
    join public.exports e on e.id=j.export_id and e.brand_id=j.brand_id
    join public.projects p on p.id=e.project_id and p.brand_id=j.brand_id
    left join public.planner_items pi on pi.id=j.planner_item_id and pi.brand_id=j.brand_id
    left join public.campaigns c on c.id=pi.campaign_id and c.brand_id=j.brand_id
    where j.brand_id=p_brand and j.analytics_hidden_at is null and public.cfa_analytics_publication(j.id,j.brand_id,a.id)
      and public.cfa_analytics_authorized(p_brand,a.id)
      and j.platform_confirmed_at<(p_end+1)::timestamp at time zone 'America/Los_Angeles'
      and (p_publication is null or j.id=p_publication) and (p_account is null or a.id=p_account)
      and (p_project is null or e.project_id=p_project) and (p_campaign is null or pi.campaign_id=p_campaign)
      and (p_format is null or p.content_type=p_format) and (p_language is null or p.brief->>'language'=p_language)
      and (nullif(trim(p_query),'') is null or strpos(lower(coalesce(j.metadata->>'title','')||' '||p.name),lower(trim(p_query)))>0)
  ), measured as (
    select m.publishing_job_id,m.metric,m.value,m.retrieved_at,(m.period_start at time zone 'America/Los_Angeles')::date as day
    from public.analytics_measurements m join filtered f on f.id=m.publishing_job_id
    where m.brand_id=p_brand and m.sync_job_id is not null and m.source='youtube_analytics_daily_v1'
      and m.retrieved_at>now()-interval '30 days'
      and m.period_start>=p_start::timestamp at time zone 'America/Los_Angeles'
      and m.period_start<(p_end+1)::timestamp at time zone 'America/Los_Angeles'
  ), daily as (
    select publishing_job_id,day,max(retrieved_at) as synced,
      jsonb_object_agg(metric,value) as metrics from measured group by publishing_job_id,day
  ), sums as (
    select publishing_job_id,max(synced) as synced,count(*) filter (where metrics ? 'views') as reporting_days,
      sum((metrics->>'views')::numeric) as views,sum((metrics->>'watch_minutes')::numeric) as watch_minutes,
      sum((metrics->>'likes')::numeric) as likes,sum((metrics->>'comments')::numeric) as comments,
      sum((metrics->>'shares')::numeric) as shares,sum((metrics->>'subscribers_gained')::numeric) as subscribers_gained,
      sum((metrics->>'subscribers_lost')::numeric) as subscribers_lost,
      sum((metrics->>'average_view_seconds')::numeric*(metrics->>'views')::numeric) /
        nullif(sum((metrics->>'views')::numeric) filter(where metrics ? 'average_view_seconds'),0) as average_view_seconds
    from daily group by publishing_job_id
  ), expanded as (
    select f.*,s.synced,s.reporting_days,s.views,s.watch_minutes,s.likes,s.comments,s.shares,
      s.subscribers_gained,s.subscribers_lost,s.average_view_seconds
    from filtered f left join sums s on f.id=s.publishing_job_id
  ), visible as (
    select * from expanded order by views desc nulls last,confirmed desc,id limit 20 offset p_offset
  ), graph as (
    select d.day,sum((d.metrics->>'views')::numeric) as views,sum((d.metrics->>'watch_minutes')::numeric) as watch_minutes,
      sum((d.metrics->>'likes')::numeric) as likes,sum((d.metrics->>'comments')::numeric) as comments,
      sum((d.metrics->>'shares')::numeric) as shares,sum((d.metrics->>'subscribers_gained')::numeric) as subscribers_gained,
      sum((d.metrics->>'subscribers_lost')::numeric) as subscribers_lost
    from daily d group by d.day
  ), publication_days as (
    select (confirmed at time zone 'America/Los_Angeles')::date as day,count(*) as publications from filtered
      where confirmed>=p_start::timestamp at time zone 'America/Los_Angeles' group by 1
  ), groups as (
    select format,campaign,campaign_name,count(*) as items,count(views) as measured,sum(views) as views,sum(watch_minutes) as watch_minutes
    from expanded group by format,campaign,campaign_name
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(v) order by v.views desc nulls last,v.confirmed desc,v.id) from visible v),'[]'),
    'daily',coalesce((select jsonb_agg(to_jsonb(g) order by g.day) from graph g),'[]'),
    'publishing',coalesce((select jsonb_agg(to_jsonb(g) order by g.day) from publication_days g),'[]'),
    'groups',coalesce((select jsonb_agg(to_jsonb(g) order by g.views desc nulls last) from groups g),'[]'),
    'total', (select count(*) from expanded),
    'measured', (select count(views) from expanded),
    'cohort', (select md5(string_agg(id::text,',' order by id)) from expanded),
    'complete', (select coalesce(bool_and(reporting_days=p_end-p_start+1 and views is not null),false)
      and count(*)=count(reporting_days) from expanded),
    'published', (select coalesce(sum(publications),0) from publication_days),
    'synced', (select max(synced) from daily),
    'cumulative',(select jsonb_build_object('metrics',jsonb_object_agg(m.metric,m.value),'retrievedAt',max(m.retrieved_at))
      from public.analytics_measurements m join filtered f on f.id=m.publishing_job_id
      where p_publication is not null and m.source='youtube_data_cumulative_v1' and m.sync_job_id is not null
        and m.retrieved_at>now()-interval '30 days' having count(*)>0),
    'source','youtube_analytics_daily_v1'
  ) into payload;
  return payload;
end $$;

create table public.analytics_decisions(
  brand_id uuid not null, publication_id uuid not null, kind text not null check(kind in ('format_followup','engagement_review','coverage')),
  status text not null check(status in ('saved','dismissed')),
  actor uuid references auth.users(id) on delete set null, updated_at timestamptz not null default now(),
  primary key(brand_id,publication_id,kind),
  foreign key(brand_id,publication_id) references public.publishing_jobs(brand_id,id)
);
alter table public.analytics_decisions enable row level security;
revoke all on public.analytics_decisions from public,anon,authenticated,service_role;
grant select on public.analytics_decisions to authenticated;
create policy analytics_decisions_read on public.analytics_decisions for select to authenticated using(public.cfa_can_read_brand(brand_id));

create function public.cfa_analytics_handoff(p_brand uuid,p_publication uuid,p_kind text,p_action text,p_idea uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare published public.publishing_jobs%rowtype; project_key uuid; project_name text; idea text; outcome uuid;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Brand writer required' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('format_followup','engagement_review','coverage')
    or p_action is null or p_action not in ('saved','dismissed','planner','assistant')
    then raise exception 'Invalid recommendation action' using errcode='22023'; end if;
  select * into published from public.publishing_jobs where id=p_publication and brand_id=p_brand;
  if not found or not public.cfa_analytics_publication(p_publication,p_brand,published.social_account_id)
    or not public.cfa_analytics_authorized(p_brand,published.social_account_id)
    then raise exception 'Publication is unavailable' using errcode='22023'; end if;
  select p.id,p.name into project_key,project_name from public.exports e join public.projects p
    on p.brand_id=e.brand_id and p.id=e.project_id and p.archived_at is null
    where e.id=published.export_id and e.brand_id=p_brand;
  if not found then raise exception 'Active project required' using errcode='22023'; end if;
  if p_action in ('saved','dismissed') then
    insert into public.analytics_decisions(brand_id,publication_id,kind,status,actor)
      values(p_brand,p_publication,p_kind,p_action,auth.uid())
      on conflict(brand_id,publication_id,kind) do update set status=excluded.status,actor=excluded.actor,updated_at=now();
    return p_publication;
  end if;
  if p_idea is null then raise exception 'Handoff identifier required' using errcode='22023'; end if;
  -- Copy the editorial hypothesis and the user's project name only.
  idea:=left(case p_kind when 'format_followup' then 'Plan a comparable follow-up for '
    when 'engagement_review' then 'Review audience engagement for ' else 'Review analytics coverage for ' end||project_name,120);
  if p_action='planner' then
    insert into public.planner_items(id,brand_id,project_id,title,description,status,production_stage)
      values(p_idea,p_brand,project_key,idea,'Observational analytics follow-up. Review the latest evidence before producing content.','idea','idea')
      on conflict(id) do nothing returning id into outcome;
  else
    outcome:=public.cfa_create_conversation(p_brand,project_key,p_idea,idea);
  end if;
  return outcome;
end $$;

create table public.analytics_experiments(
  id uuid primary key, brand_id uuid not null, publication_id uuid not null,
  body jsonb not null, updated_at timestamptz not null default now(),
  foreign key(brand_id,publication_id) references public.publishing_jobs(brand_id,id)
);
alter table public.analytics_experiments enable row level security;
revoke all on public.analytics_experiments from public,anon,authenticated,service_role;
grant select on public.analytics_experiments to authenticated;
create policy analytics_experiments_read on public.analytics_experiments for select to authenticated using(public.cfa_can_read_brand(brand_id));
create function public.cfa_analytics_experiment(p_brand uuid,p_id uuid,p_publication uuid,p_body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; target public.publishing_jobs%rowtype;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Brand writer required' using errcode='42501'; end if;
  select * into target from public.publishing_jobs where id=p_publication and brand_id=p_brand;
  if not found or not public.cfa_analytics_publication(p_publication,p_brand,target.social_account_id)
    or not public.cfa_analytics_authorized(p_brand,target.social_account_id) or p_id is null
    or jsonb_typeof(p_body) is distinct from 'object' or length(p_body::text)>12000
    or coalesce(length(trim(p_body->>'name')),0) not between 1 and 120
    or coalesce(length(trim(p_body->>'hypothesis')),0) not between 1 and 2000
    or coalesce(p_body->>'type','') not in ('thumbnail','title','hook','duration','publishing_time','format')
    or coalesce(p_body->>'status','') not in ('draft','observing','complete')
    or public.cfa_analytics_metric_unit(p_body->>'metric') is null
    or exists(select 1 from jsonb_each(p_body) where key not in
      ('name','hypothesis','type','status','metric','supporting','original','alternative','start','end','notes') or jsonb_typeof(value)<>'string')
    or coalesce(p_body->>'start','') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$'
    or coalesce(p_body->>'end','') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$'
    or (nullif(p_body->>'start','')::date>nullif(p_body->>'end','')::date)
    then raise exception 'Invalid observational experiment' using errcode='22023'; end if;
  insert into public.analytics_experiments(id,brand_id,publication_id,body) values(p_id,p_brand,p_publication,p_body)
    on conflict(id) do update set body=excluded.body,updated_at=now()
    where analytics_experiments.brand_id=p_brand and analytics_experiments.publication_id=p_publication returning id into result;
  if result is null then raise exception 'Experiment unavailable' using errcode='42501'; end if;
  return result;
end $$;

revoke all on function public.cfa_analytics_scope(text[]),public.cfa_analytics_authorized(uuid,uuid),
  public.cfa_analytics_publication(uuid,uuid,uuid),public.cfa_analytics_metric_unit(text),public.cfa_analytics_disconnect(),
  public.cfa_analytics_request(uuid,uuid,uuid),public.cfa_analytics_claim(),public.cfa_analytics_batch(uuid,uuid),
  public.cfa_analytics_record(uuid,uuid,uuid,jsonb,text,jsonb),public.cfa_analytics_fail(uuid,uuid,text,text),public.cfa_analytics_recover(),
  public.cfa_analytics_report(uuid,date,date,uuid,uuid,uuid,uuid,text,text,text,integer),
  public.cfa_analytics_handoff(uuid,uuid,text,text,uuid),public.cfa_analytics_experiment(uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.cfa_analytics_request(uuid,uuid,uuid),
  public.cfa_analytics_report(uuid,date,date,uuid,uuid,uuid,uuid,text,text,text,integer),
  public.cfa_analytics_handoff(uuid,uuid,text,text,uuid),public.cfa_analytics_experiment(uuid,uuid,uuid,jsonb) to authenticated;
grant execute on function public.cfa_analytics_claim(),public.cfa_analytics_batch(uuid,uuid),
  public.cfa_analytics_record(uuid,uuid,uuid,jsonb,text,jsonb),public.cfa_analytics_fail(uuid,uuid,text,text),public.cfa_analytics_recover() to service_role;
create table public.analytics_snapshots (
  id uuid primary key default gen_random_uuid(), brand_id uuid not null, project_id uuid not null, account_id uuid not null,
  data_hash text not null, evidence jsonb not null, expires_at timestamptz not null,
  foreign key(brand_id,project_id) references public.projects(brand_id,id),
  foreign key(brand_id,account_id) references public.social_accounts(brand_id,id)
);
alter table public.analytics_snapshots enable row level security;
revoke all on public.analytics_snapshots from public,anon,authenticated,service_role;
create index analytics_snapshot_account on public.analytics_snapshots(account_id,expires_at);
create index analytics_snapshot_expiry on public.analytics_snapshots(expires_at);

create function public.cfa_analytics_capture(p_brand uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare account uuid; final_day date:=(now() at time zone 'America/Los_Angeles')::date-1; first_day date:=final_day-27;
  payload jsonb; age_limit timestamptz; key uuid; checksum text;
begin
  select j.social_account_id into account from public.analytics_measurements m
    join public.publishing_jobs j on j.id=m.publishing_job_id and j.brand_id=m.brand_id
    join public.exports e on e.id=j.export_id and e.brand_id=j.brand_id and e.project_id=p_project
    where j.brand_id=p_brand and m.sync_job_id is not null and m.retrieved_at>now()-interval '30 days'
      and m.source='youtube_analytics_daily_v1' and m.metric='views' and m.period_start>=first_day::timestamp at time zone 'America/Los_Angeles'
      and public.cfa_analytics_publication(j.id,p_brand,j.social_account_id)
      and public.cfa_analytics_authorized(p_brand,j.social_account_id)
    order by m.retrieved_at desc,j.social_account_id limit 1;
  if account is null then raise exception 'Synchronize verified project analytics first' using errcode='22023'; end if;
  payload:=public.cfa_analytics_report(p_brand,first_day,final_day,account,null,p_project);
  if coalesce((payload->>'measured')::integer,0)=0 then
    raise exception 'Synchronize verified project analytics first' using errcode='22023'; end if;
  -- Expire the snapshot with its oldest source row, never at a later date.
  select min(m.retrieved_at)+interval '30 days' into age_limit from public.analytics_measurements m
    join public.publishing_jobs j on j.id=m.publishing_job_id and j.brand_id=m.brand_id
    join public.exports e on e.id=j.export_id and e.brand_id=j.brand_id and e.project_id=p_project
    where j.brand_id=p_brand and j.social_account_id=account and m.sync_job_id is not null
      and m.retrieved_at>now()-interval '30 days' and m.period_start>=first_day::timestamp at time zone 'America/Los_Angeles';
  payload:=jsonb_build_object('start',first_day,'end',final_day,'source',payload->'source','rows',payload->'rows');
  checksum:=encode(sha256(convert_to(payload::text,'UTF8')),'hex');
  insert into public.analytics_snapshots(brand_id,project_id,account_id,data_hash,evidence,expires_at)
    values(p_brand,p_project,account,checksum,payload,age_limit) returning id into key;
  return jsonb_build_object('id',key,'hash',checksum);
end $$;

create function public.cfa_analytics_snapshot_valid(p_workflow uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.workflow_runs w join public.analytics_snapshots s
    on s.id=(w.plan#>>'{analytics,id}')::uuid and s.brand_id=w.brand_id and s.project_id=w.project_id
    and s.data_hash=w.plan#>>'{analytics,hash}'
    where w.id=p_workflow and s.expires_at>now() and public.cfa_analytics_authorized(s.brand_id,s.account_id))
$$;

create function public.cfa_analytics_task_visible(p_workflow uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.workflow_runs w where w.id=p_workflow and public.cfa_can_read_brand(w.brand_id)
    and (w.template_key is distinct from 'analytics-review' or public.cfa_analytics_snapshot_valid(w.id)))
$$;
drop policy agent_tasks_read on public.agent_tasks;
create policy agent_tasks_read on public.agent_tasks for select to authenticated using(public.cfa_analytics_task_visible(workflow_id));

create function public.cfa_analytics_agent_input(p_task uuid,p_lease uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select s.evidence from public.agent_tasks t join public.workflow_runs w on w.id=t.workflow_id and w.brand_id=t.brand_id
    join public.analytics_snapshots s on s.id=(w.plan#>>'{analytics,id}')::uuid and s.brand_id=w.brand_id and s.project_id=w.project_id
    where t.id=p_task and t.lease=p_lease and t.state='running' and t.lease_until>now()
      and t.task_spec->>'role'='analytics' and w.template_key='analytics-review' and public.cfa_agent_has_checkpoint(w.id)
$$;

create function public.cfa_analytics_purge_snapshots(p_account uuid default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  with removed as (delete from public.analytics_snapshots where account_id=p_account or expires_at<=now() returning id)
  update public.agent_tasks t set artifact=null,artifact_hash=null
    from public.workflow_runs w join removed s on s.id=(w.plan#>>'{analytics,id}')::uuid
    where t.workflow_id=w.id and w.template_key='analytics-review' and t.artifact is not null;
end $$;

revoke all on function public.cfa_analytics_capture(uuid,uuid),public.cfa_analytics_snapshot_valid(uuid),
  public.cfa_analytics_task_visible(uuid),public.cfa_analytics_agent_input(uuid,uuid),public.cfa_analytics_purge_snapshots(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.cfa_analytics_task_visible(uuid) to authenticated;
grant execute on function public.cfa_analytics_agent_input(uuid,uuid) to service_role;

create or replace function public.cfa_agent_templates()
returns jsonb language sql immutable set search_path='' as $$
  select '{
    "analytics-review":[["analytics","Verify analytics snapshot",[]],["analytics","Validate provider measurements",[1]],["analytics","Analyze comparable performance",[2]],["analytics","Prepare report for human review",[3]]],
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

create or replace function public.cfa_agent_supported(p_role text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_role in ('orchestrator','project-manager','workflow-planner','budget-controller','research','strategy',
   'scriptwriter','storyboard','prompt','seo','qa','rendering','publishing','monitoring','triage','analytics'),false)
$$;

create or replace function public.cfa_agent_build(p_brand uuid,p_project uuid,p_id uuid,p_template text,p_objective text,p_budget numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); workflow public.workflow_runs%rowtype;
  steps jsonb:=public.cfa_agent_templates()->p_template; step jsonb; i integer:=0; dependency integer;
  cfg public.agent_configurations%rowtype; snapshot jsonb; plan_data jsonb; task_ids uuid[]:='{}'; task_id uuid;
  project_name text; research jsonb; seo jsonb; approvals jsonb; analytics jsonb;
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
  if p_template='analytics-review' then analytics:=public.cfa_analytics_capture(p_brand,p_project); end if;
  plan_data:=jsonb_build_object('version',1,'objective',trim(p_objective),'projectName',project_name,'projectId',p_project,
    'template',p_template,'budget',p_budget,'research',research,'seo',seo,'approvals',approvals,'steps','[]'::jsonb);
  if analytics is not null then plan_data:=plan_data||jsonb_build_object('analytics',analytics); end if;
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

create or replace function public.cfa_agent_has_checkpoint(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.workflow_runs w join public.workflow_checkpoints c on c.workflow_id=w.id and c.brand_id=w.brand_id
    join public.projects p on p.id=w.project_id and p.brand_id=w.brand_id and p.archived_at is null
    join public.brands b on b.id=w.brand_id and b.archived_at is null
    join public.brand_members bm on bm.brand_id=w.brand_id and bm.user_id=c.approved_by and bm.workspace_id=b.workspace_id
    join public.workspace_members wm on wm.workspace_id=b.workspace_id and wm.user_id=bm.user_id
    where w.id=p_id and c.checkpoint_type='plan_v1' and c.artifact_hash=w.plan_hash and c.approved_at is not null
      and bm.role in ('manager','creator')
      and (w.template_key is distinct from 'analytics-review' or public.cfa_analytics_snapshot_valid(w.id)))
$$;

commit;
