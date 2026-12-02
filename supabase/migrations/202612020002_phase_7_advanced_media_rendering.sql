begin;

create table public.media_render_profiles (
 id text primary key check(id in ('landscape-720','portrait-720','square-720','landscape-1080')),
 enabled boolean not null default false
);
alter table public.media_render_profiles enable row level security;
revoke all on public.media_render_profiles from public,anon,authenticated,service_role;
insert into public.media_render_profiles(id) values ('landscape-720'),('portrait-720'),('square-720'),('landscape-1080');
create function public.cfa_enabled_render_profiles()
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(id order by id),'{}') from public.media_render_profiles where enabled and auth.uid() is not null;
$$;
revoke all on function public.cfa_enabled_render_profiles() from public,anon,authenticated,service_role;
grant execute on function public.cfa_enabled_render_profiles() to authenticated;

create table public.render_plans (
  export_id uuid primary key references public.exports(id),
  brand_id uuid not null references public.brands(id),
  plan jsonb not null,
  plan_hash text not null check (plan_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create table public.render_execution (
  export_id uuid primary key references public.render_plans(export_id),
  lease uuid,
  expires_at timestamptz,
  attempts integer not null default 0 check(attempts between 0 and 3),
  stage text not null default 'queued' check(stage in (
    'queued','preparing_sources','rendering','output_verified','completed','retryable','reconciliation','cancelled'
  )),
  updated_at timestamptz not null default now(),
  check ((lease is null) = (expires_at is null))
);
alter table public.render_plans enable row level security;
alter table public.render_execution enable row level security;
revoke all on public.render_plans, public.render_execution from public, anon, authenticated, service_role;
create index render_plans_brand_created on public.render_plans(brand_id,created_at desc,export_id);

-- Legacy exports retain the original uniqueness and worker entry point.
drop index public.exports_timeline_render_idx;
create unique index exports_timeline_render_idx on public.exports(timeline_version_id)
 where export_type='timeline_mp4' and not (settings ? 'profile') and status in ('queued','processing','verified');
create unique index exports_profile_render_idx on public.exports(timeline_version_id,(settings->>'profile'),(settings->>'fps'))
 where export_type='timeline_mp4' and settings ? 'profile' and status in ('queued','processing','verified');
create or replace function public.cfa_request_timeline_render(p_brand uuid, p_project uuid, p_timeline uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  timeline public.timeline_versions%rowtype;
  export_key uuid;
begin
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor and bm.role in ('manager','creator')
    for share of b,bm,wm
  ) then raise exception 'Export authority is required' using errcode = '42501'; end if;
  select t.* into timeline from public.timeline_versions t
  join public.projects p on p.brand_id = t.brand_id and p.id = t.project_id
  where t.id = p_timeline and t.project_id = p_project and t.brand_id = p_brand
    and p.archived_at is null for share of t,p;
  if not found or timeline.raw_master_version_id is null or timeline.language is null
    then raise exception 'Select a saved language timeline with a verified raw master' using errcode = '22023'; end if;
  if jsonb_typeof(timeline.tracks) is distinct from 'array' then
    raise exception 'Invalid timeline version' using errcode = '22023';
  end if;
  if jsonb_array_length(timeline.tracks) > 24 then
    raise exception 'This renderer supports up to 24 clips' using errcode = '22023';
  end if;

  insert into public.exports(brand_id,project_id,timeline_version_id,export_type,status,settings)
    values(p_brand,p_project,p_timeline,'timeline_mp4','queued',
      jsonb_build_object('requestedBy',actor,'language',timeline.language))
    on conflict (timeline_version_id) where export_type = 'timeline_mp4' and not (settings ? 'profile') and status in ('queued','processing','verified')
    do nothing returning id into export_key;
  if export_key is null then
    select id into strict export_key from public.exports
      where timeline_version_id = p_timeline and brand_id = p_brand and project_id = p_project
        and export_type = 'timeline_mp4' and not (settings ? 'profile') and status in ('queued','processing','verified');
  end if;
  return export_key;
end;
$$;

create or replace function public.cfa_claim_timeline_render()
returns uuid language plpgsql security definer set search_path = '' as $$
declare export_key uuid;
begin
  select id into export_key from public.exports where export_type = 'timeline_mp4' and not (settings ? 'profile') and status = 'queued'
    order by created_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.exports set status = 'processing' where id = export_key;
  return export_key;
end;
$$;

create function public.cfa_request_profile_render(p_brand uuid,p_project uuid,p_timeline uuid,p_profile text,p_fps integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  timeline public.timeline_versions%rowtype;
  export_key uuid;
  input_plan jsonb;
  source_ids uuid[];
  input_sources jsonb;
  output_width integer;
  output_height integer;
begin
  if coalesce(p_profile,'') not in ('landscape-720','portrait-720','square-720','landscape-1080')
    or coalesce(p_fps,0) not in (24,25,30) then raise exception 'Unsupported profile' using errcode='22023'; end if;
  if not exists(select 1 from public.media_render_profiles where id=p_profile and enabled)
    then raise exception 'Profile is disabled' using errcode='22023'; end if;
  output_width:=case p_profile when 'landscape-1080' then 1920 when 'landscape-720' then 1280 else 720 end;
  output_height:=case p_profile when 'landscape-1080' then 1080 when 'portrait-720' then 1280 else 720 end;
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor and bm.role in ('manager','creator')
    for share of b,bm,wm
  ) then raise exception 'Export authority is required' using errcode = '42501'; end if;
  select t.* into timeline from public.timeline_versions t
  join public.projects p on p.brand_id = t.brand_id and p.id = t.project_id
  where t.id = p_timeline and t.project_id = p_project and t.brand_id = p_brand
    and p.archived_at is null for share of t,p;
  if not found or timeline.raw_master_version_id is null or timeline.language is null
    then raise exception 'Select a saved language timeline with a verified raw master' using errcode = '22023'; end if;
  if jsonb_typeof(timeline.tracks) is distinct from 'array' then
    raise exception 'Invalid timeline version' using errcode = '22023';
  end if;
  if jsonb_array_length(timeline.tracks) > 24 then
    raise exception 'This renderer supports up to 24 clips' using errcode = '22023';
  end if;

  select array_agg(distinct id) into source_ids from (
    select timeline.raw_master_version_id as id
    union all
    select (clip->>'assetVersionId')::uuid from jsonb_array_elements(timeline.tracks) clip
      where nullif(clip->>'assetVersionId','') is not null
  ) ids;
  select jsonb_agg(jsonb_build_object('id',v.id,'checksum',v.checksum,'size',v.size_bytes,'mime',v.mime_type) order by v.id)
    into input_sources from public.asset_versions v join public.media_assets a on a.id=v.asset_id and a.brand_id=v.brand_id
    where v.id=any(source_ids) and v.brand_id=p_brand and v.verified_at is not null and a.archived_at is null
      and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes between 1 and 8388608
      and v.mime_type in ('video/mp4','audio/wav','image/png','image/jpeg','image/webp');
  if coalesce(jsonb_array_length(input_sources),0)<>cardinality(source_ids) or not exists (
    select 1 from public.asset_versions where id=timeline.raw_master_version_id and mime_type='video/mp4'
  ) then raise exception 'A verified source is unavailable' using errcode='22023'; end if;

  input_plan:=jsonb_build_object('schema',1,'brand',p_brand,'project',p_project,'timeline',p_timeline,
    'master',timeline.raw_master_version_id,'language',timeline.language,'clips',timeline.tracks,'sources',input_sources,
    'profile',p_profile,'fps',p_fps,'width',output_width,'height',output_height,'maxDurationMs',90000,
    'maxOutputBytes',8388608,'requestedBy',actor);
  insert into public.exports(brand_id,project_id,timeline_version_id,export_type,status,settings)
    values(p_brand,p_project,p_timeline,'timeline_mp4','queued',
      jsonb_build_object('requestedBy',actor,'language',timeline.language,'profile',p_profile,'fps',p_fps,'planHash',encode(sha256(convert_to(input_plan::text,'UTF8')),'hex')))
    on conflict (timeline_version_id,(settings->>'profile'),(settings->>'fps'))
      where export_type='timeline_mp4' and settings ? 'profile' and status in ('queued','processing','verified')
    do nothing returning id into export_key;
  if export_key is null then
    select id into strict export_key from public.exports where timeline_version_id=p_timeline and brand_id=p_brand
      and export_type='timeline_mp4' and settings->>'profile'=p_profile and settings->>'fps'=p_fps::text
      and status in ('queued','processing','verified');
  else
    insert into public.render_plans(export_id,brand_id,plan,plan_hash)
      values(export_key,p_brand,input_plan,encode(sha256(convert_to(input_plan::text,'UTF8')),'hex'));
    insert into public.render_execution(export_id) values(export_key);
  end if;
  return export_key;
end;
$$;

create function public.cfa_profile_render_claim(p_profiles text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid; token uuid:=gen_random_uuid();
begin
  select e.export_id into selected from public.render_execution e
   join public.render_plans p using(export_id) join public.exports x on x.id=e.export_id
   where e.attempts<3 and x.status in ('queued','processing') and p.plan->>'profile'=any(p_profiles) and exists(select 1 from public.media_render_profiles cfg where cfg.id=p.plan->>'profile' and cfg.enabled)
    and (e.stage in ('queued','retryable') or (e.expires_at<now() and e.stage in ('preparing_sources','rendering','output_verified')))
   order by p.created_at,e.export_id for update of e skip locked limit 1;
  if selected is null then return null; end if;
  update public.render_execution set lease=token,expires_at=now()+interval '10 minutes',
    attempts=attempts+1,stage='preparing_sources',updated_at=now() where export_id=selected;
  update public.exports set status='processing' where id=selected;
  return (select jsonb_build_object('exportId',selected,'lease',token,'plan',plan,'planHash',plan_hash,
    'canonicalPlan',plan::text) from public.render_plans where export_id=selected);
end;
$$;

create function public.cfa_profile_render_update(p_export uuid,p_lease uuid,p_stage text,p_output uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare job public.render_execution%rowtype; plan jsonb;
begin
  select * into job from public.render_execution where export_id=p_export and lease=p_lease
    and p_lease is not null and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Render lease unavailable' using errcode='42501'; end if;
  select p.plan into strict plan from public.render_plans p where p.export_id=p_export;
  if p_stage is null or p_stage not in ('rendering','output_verified','completed','retryable')
    or (p_stage='rendering' and job.stage<>'preparing_sources')
    or (p_stage='output_verified' and job.stage not in ('preparing_sources','rendering'))
    or (p_stage='completed' and (p_output is distinct from p_export or job.stage<>'output_verified'))
    or (p_stage<>'completed' and p_output is not null)
    then raise exception 'Invalid render transition' using errcode='22023'; end if;
  if p_stage<>'retryable' and not exists (
    select 1 from public.brands b join public.brand_members bm on bm.brand_id=b.id and bm.workspace_id=b.workspace_id
      join public.workspace_members wm on wm.workspace_id=b.workspace_id and wm.user_id=bm.user_id
    where b.id=(plan->>'brand')::uuid and b.archived_at is null and bm.user_id=(plan->>'requestedBy')::uuid
      and bm.role in ('manager','creator') for share of b,bm,wm
  ) then raise exception 'Export authority is required' using errcode='42501'; end if;
  if p_stage='completed' then
    perform public.cfa_finish_timeline_render(p_export,p_output);
  elsif p_stage='retryable' and job.attempts=3 then
    p_stage:='reconciliation';
  end if;
  update public.render_execution set stage=p_stage,updated_at=now(),
    lease=case when p_stage in ('rendering','output_verified') then p_lease end,
    expires_at=case when p_stage in ('rendering','output_verified') then now()+interval '10 minutes' end
    where export_id=p_export;
end;
$$;

create function public.cfa_profile_render_list(p_brand uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) from (
   select p.export_id,p.plan->>'profile' as profile,p.plan->>'fps' as fps,p.plan->>'language' as language,
     x.timeline_version_id,x.project_id,j.name as project_name,p.created_at,e.updated_at,e.attempts,
     case when e.attempts=3 and e.expires_at<now() then 'reconciliation' else e.stage end as stage
   from public.render_plans p join public.render_execution e using(export_id)
   join public.exports x on x.id=p.export_id join public.projects j on j.id=x.project_id and j.brand_id=p.brand_id
   where p.brand_id=p_brand and public.cfa_can_read_brand(p_brand)
   order by p.created_at desc,p.export_id limit 25
 ) rows;
$$;

create function public.cfa_profile_render_cancel(p_export uuid)
returns void language plpgsql security definer set search_path='' as $$
declare job public.render_execution%rowtype;
begin
  select e.* into job from public.render_execution e join public.render_plans p using(export_id)
   join public.brands b on b.id=p.brand_id and b.archived_at is null
   join public.brand_members m on m.brand_id=b.id and m.workspace_id=b.workspace_id
   join public.workspace_members w on w.workspace_id=m.workspace_id and w.user_id=m.user_id
   where e.export_id=p_export and m.user_id=auth.uid() and m.role in ('manager','creator')
     and (m.role='manager' or p.plan->>'requestedBy'=auth.uid()::text)
   for update of e for share of b,m,w;
  if not found then raise exception 'Render access denied' using errcode='42501'; end if;
  if job.stage<>'queued' then raise exception 'Only unclaimed renders can be cancelled' using errcode='22023'; end if;
  update public.render_execution set stage='cancelled',updated_at=now() where export_id=p_export;
  update public.exports set status='failed' where id=p_export;
end;
$$;

revoke all on function public.cfa_request_profile_render(uuid,uuid,uuid,text,integer),
 public.cfa_profile_render_list(uuid),public.cfa_profile_render_cancel(uuid),
 public.cfa_profile_render_claim(text[]),public.cfa_profile_render_update(uuid,uuid,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_request_profile_render(uuid,uuid,uuid,text,integer),
 public.cfa_profile_render_list(uuid),public.cfa_profile_render_cancel(uuid) to authenticated;
grant execute on function public.cfa_profile_render_claim(text[]),public.cfa_profile_render_update(uuid,uuid,text,uuid) to service_role;

-- Operators provision tested quotas per workspace. No existing workspace is auto-enrolled.
create table public.media_upload_policies (
 workspace_id uuid primary key references public.workspaces(id),
 max_asset_bytes bigint not null check(max_asset_bytes between 8388609 and 67108864),
 max_active_bytes bigint not null check(max_active_bytes>=70254592),
 max_workspace_bytes bigint not null check(max_workspace_bytes>=max_active_bytes)
);
create table public.media_upload_sessions (
 id uuid primary key,
 workspace_id uuid not null references public.workspaces(id),
 brand_id uuid not null references public.brands(id),
 actor uuid not null references auth.users(id),
 filename text not null,
 mime text not null check(mime in ('video/mp4','audio/wav')),
 bytes bigint not null check(bytes between 1 and 67108864),
 object_path text not null unique,
 state text not null default 'initialized' check(state in ('initialized','queued','validating','ready','failed','cancelled','purged')),
 lease uuid,
 lease_until timestamptz,
 attempts integer not null default 0 check(attempts between 0 and 3),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '2 hours',
 updated_at timestamptz not null default now(),
 foreign key(workspace_id,brand_id) references public.brands(workspace_id,id)
);
alter table public.media_upload_policies enable row level security;
alter table public.media_upload_sessions enable row level security;
revoke all on public.media_upload_policies,public.media_upload_sessions from public,anon,authenticated,service_role;
create index media_upload_workspace_active on public.media_upload_sessions(workspace_id,state,expires_at);
create index media_upload_queue on public.media_upload_sessions(created_at,id) where state in ('queued','validating');

create function public.cfa_large_media_control(p_actor uuid,p_brand uuid,p_id uuid,p_action text,
 p_filename text default null,p_mime text default null,p_bytes bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare scope uuid; policy public.media_upload_policies%rowtype; job public.media_upload_sessions%rowtype;
 active_bytes bigint; used_bytes bigint;
begin
 select workspace_id into scope from public.brands where id=p_brand and archived_at is null;
 if scope is null or p_id is null or p_actor is null then raise exception 'Media access denied' using errcode='42501'; end if;
 perform 1 from public.workspaces where id=scope for update;
 if not exists(select 1 from public.brand_members m join public.workspace_members w using(workspace_id,user_id)
  join public.brands b on b.id=m.brand_id and b.workspace_id=m.workspace_id
  where m.brand_id=p_brand and m.workspace_id=scope and m.user_id=p_actor and m.role in ('manager','creator')
    and b.archived_at is null for share of m,w,b) then raise exception 'Media access denied' using errcode='42501'; end if;
 select * into job from public.media_upload_sessions where id=p_id for update;
 if found and (job.brand_id<>p_brand or job.actor<>p_actor) then raise exception 'Media access denied' using errcode='42501'; end if;
 if p_action='initialize' then
  select * into policy from public.media_upload_policies where workspace_id=scope;
  if not found then raise exception 'Large uploads unavailable' using errcode='42501'; end if;
  if coalesce(p_mime,'') not in ('video/mp4','audio/wav') or coalesce(p_bytes,0) not between 1 and policy.max_asset_bytes
     or coalesce(length(trim(p_filename)),0) not between 1 and 120
     then raise exception 'Invalid media declaration' using errcode='22023'; end if;
  if job.id is not null and (job.filename<>trim(p_filename) or job.mime<>p_mime or job.bytes<>p_bytes
    or job.state<>'initialized' or job.expires_at<=now()) then raise exception 'Upload session unavailable' using errcode='22023'; end if;
  if job.id is not null then
   update public.media_upload_sessions set expires_at=now()+interval '2 hours',updated_at=now()
    where id=job.id returning * into job;
  end if;
  if job.id is null then
   -- Signed storage tokens enforce the bucket limit, which may exceed the declared upload size.
   -- Hold the full configured bucket envelope until verification or supervised removal.
   select count(*)*70254592 into active_bytes from public.media_upload_sessions
      where workspace_id=scope and state not in ('ready','purged');
   select coalesce(sum(v.size_bytes+coalesce((v.metadata#>>'{derived,poster,bytes}')::bigint,0)+coalesce((v.metadata#>>'{derived,proxy,bytes}')::bigint,0)),0) into used_bytes from public.asset_versions v join public.brands b on b.id=v.brand_id
    where b.workspace_id=scope;
   if active_bytes+70254592>policy.max_active_bytes or used_bytes+active_bytes+70254592>policy.max_workspace_bytes
      then raise exception 'Storage allocation unavailable' using errcode='23514'; end if;
   insert into public.media_upload_sessions(id,workspace_id,brand_id,actor,filename,mime,bytes,object_path)
    values(p_id,scope,p_brand,p_actor,trim(p_filename),p_mime,p_bytes,
     p_brand::text||'/'||p_id::text||'/'||p_id::text||'/source.'||case p_mime when 'video/mp4' then 'mp4' else 'wav' end)
    returning * into job;
  end if;
 elsif job.id is null then raise exception 'Upload session unavailable' using errcode='22023';
 elsif p_action='queue' and job.state='initialized' and job.expires_at>now() then
  update public.media_upload_sessions set state='queued',updated_at=now() where id=job.id returning * into job;
 elsif p_action='queue' and job.state in ('queued','validating','ready') then null;
 elsif p_action='cancel' and job.state in ('initialized','queued') then
  update public.media_upload_sessions set state='cancelled',updated_at=now() where id=job.id returning * into job;
 else raise exception 'Upload operation unavailable' using errcode='22023';
 end if;
 return jsonb_build_object('id',job.id,'path',job.object_path,'state',job.state);
end;
$$;

create function public.cfa_large_media_claim()
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid; job public.media_upload_sessions%rowtype;
begin
 update public.media_upload_sessions set state='failed',lease=null,lease_until=null,updated_at=now()
  where state='validating' and attempts=3 and lease_until<now();
 select id into selected from public.media_upload_sessions
  where attempts<3 and (state='queued' or (state='validating' and lease_until<now()))
  order by created_at,id for update skip locked limit 1;
 if selected is null then return null; end if;
 update public.media_upload_sessions set state='validating',lease=gen_random_uuid(),lease_until=now()+interval '10 minutes',
  attempts=attempts+1,updated_at=now() where id=selected returning * into job;
 return to_jsonb(job);
end;
$$;

create function public.cfa_large_media_finish(p_id uuid,p_lease uuid,p_checksum text,p_metadata jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare job public.media_upload_sessions%rowtype;
begin
 select * into job from public.media_upload_sessions where id=p_id;
 if not found then raise exception 'Upload unavailable' using errcode='42501'; end if;
 perform 1 from public.workspaces where id=job.workspace_id for update;
 select * into job from public.media_upload_sessions where id=p_id and state='validating'
  and lease=p_lease and lease_until>clock_timestamp() for update;
 if not found then raise exception 'Upload lease unavailable' using errcode='42501'; end if;
 if p_checksum is null then
  update public.media_upload_sessions set state='failed',lease=null,lease_until=null,updated_at=now() where id=p_id;
  return;
 end if;
 if p_checksum !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_metadata) is distinct from 'object'
   or octet_length(p_metadata::text)>12000 then raise exception 'Invalid verified media record' using errcode='22023'; end if;
 if not exists(select 1 from public.brand_members m join public.workspace_members w using(workspace_id,user_id)
  join public.brands b on b.id=m.brand_id and b.workspace_id=m.workspace_id
  where m.brand_id=job.brand_id and m.user_id=job.actor and m.role in ('manager','creator')
   and b.archived_at is null for share of m,w,b) then raise exception 'Media access denied' using errcode='42501'; end if;
 insert into public.media_assets(id,brand_id,name,category) values(job.id,job.brand_id,job.filename,split_part(job.mime,'/',1));
 insert into public.asset_versions(id,brand_id,asset_id,version_no,storage_path,mime_type,size_bytes,checksum,metadata,verified_at)
 values(job.id,job.brand_id,job.id,1,job.object_path,job.mime,job.bytes,p_checksum,p_metadata,now());
 update public.media_upload_sessions set state='ready',lease=null,lease_until=null,updated_at=now() where id=p_id;
end;
$$;

create function public.cfa_large_media_list(p_brand uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('enabled',exists(select 1 from public.media_upload_policies p join public.brands b using(workspace_id)
   join public.brand_members m on m.brand_id=b.id and m.workspace_id=b.workspace_id
   join public.workspace_members w on w.workspace_id=m.workspace_id and w.user_id=m.user_id
   where b.id=p_brand and b.archived_at is null and m.user_id=auth.uid() and m.role in ('manager','creator')),
   'sessions',coalesce((select jsonb_agg(to_jsonb(sessions)) from (
     select id,filename,mime,bytes,state,expires_at,updated_at from public.media_upload_sessions
     where brand_id=p_brand and actor=auth.uid() and public.cfa_can_read_brand(p_brand)
     order by created_at desc,id limit 20
   ) sessions),'[]'::jsonb));
$$;

revoke all on function public.cfa_large_media_control(uuid,uuid,uuid,text,text,text,bigint),
 public.cfa_large_media_claim(),public.cfa_large_media_finish(uuid,uuid,text,jsonb),public.cfa_large_media_list(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_large_media_control(uuid,uuid,uuid,text,text,text,bigint),
 public.cfa_large_media_claim(),public.cfa_large_media_finish(uuid,uuid,text,jsonb) to service_role;
grant execute on function public.cfa_large_media_list(uuid) to authenticated;

create function public.cfa_large_media_status(p_actor uuid,p_brand uuid,p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('state',s.state,'path',s.object_path,'bytes',s.bytes)
 from public.media_upload_sessions s join public.brand_members m
  on m.brand_id=s.brand_id and m.workspace_id=s.workspace_id and m.user_id=s.actor
 join public.workspace_members w on w.user_id=m.user_id and w.workspace_id=m.workspace_id
 join public.brands b on b.id=s.brand_id and b.archived_at is null
 where s.id=p_id and s.brand_id=p_brand and s.actor=p_actor and m.role in ('manager','creator');
$$;
revoke all on function public.cfa_large_media_status(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_large_media_status(uuid,uuid,uuid) to service_role;

commit;
