begin;
create table public.worker_scheduler_slots (
 lane text primary key check(lane in ('scene','assistant','byok','agents','media','render','publishing','analytics','billing','operations')),
 holder uuid not null,
 leased_until timestamptz not null,
 last_started_at timestamptz not null default now(),
 last_finished_at timestamptz,
 last_outcome text check(last_outcome in ('success','failure','timeout')),
 elapsed_ms integer check(elapsed_ms>=0)
);
alter table public.worker_scheduler_slots enable row level security;
revoke all on public.worker_scheduler_slots from public,anon,authenticated,service_role;

create function public.cfa_scheduler_acquire(p_lane text,p_holder uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_holder is null then raise exception 'Worker identity required' using errcode='22023'; end if;
 insert into public.worker_scheduler_slots(lane,holder,leased_until)
 values(p_lane,p_holder,clock_timestamp()+interval '20 minutes')
 on conflict(lane) do update set holder=excluded.holder,leased_until=excluded.leased_until,last_started_at=clock_timestamp()
  where worker_scheduler_slots.leased_until<=clock_timestamp();
 return found;
end;
$$;

create function public.cfa_scheduler_finish(p_lane text,p_holder uuid,p_outcome text,p_ms integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_outcome,'') not in ('success','failure','timeout') or coalesce(p_ms,-1) not between 0 and 1140000 then
  raise exception 'Invalid worker observation' using errcode='22023'; end if;
 update public.worker_scheduler_slots set leased_until=case when p_outcome='timeout' then leased_until else clock_timestamp() end,last_finished_at=clock_timestamp(),
  last_outcome=p_outcome,elapsed_ms=p_ms
 where lane=p_lane and holder=p_holder and leased_until>clock_timestamp();
 return found;
end;
$$;

create function public.cfa_release_observations()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_platform_allowed('security') then raise exception 'Platform access denied' using errcode='42501'; end if;
 return jsonb_build_object(
  'scheduler',coalesce((select jsonb_agg(to_jsonb(w)-'holder'-'leased_until' order by lane) from public.worker_scheduler_slots w),'[]'),
  'generationQueued',(select count(*) from public.generation_jobs where status='queued'),
  'oldestGeneration',(select min(created_at) from public.generation_jobs where status='queued'),
  'generationFailures24h',(select count(*) from public.job_events where created_at>=now()-interval '24 hours' and event_type='failed'),
  'renderQueued',(select count(*) from public.render_execution where stage in ('queued','retryable')),
  'publishReconciliation',(select count(*) from public.publishing_jobs where status='reconciliation_required'),
  'billingReconciliation',(select count(*) from public.billing_orders where state in ('reconciliation_required','refund_review'))+
   (select count(*) from public.billing_subscriptions where state='reconciliation_required'),
  'privateStorage',(select exists(select 1 from storage.buckets where id='cfa-private-media' and not public)),
  'recordedAssetBytes',(select coalesce(sum(size_bytes),0) from public.asset_versions where verified_at is not null)
 );
end;
$$;
revoke all on function public.cfa_scheduler_acquire(text,uuid),public.cfa_scheduler_finish(text,uuid,text,integer),
 public.cfa_release_observations() from public,anon,authenticated,service_role;
grant execute on function public.cfa_scheduler_acquire(text,uuid),public.cfa_scheduler_finish(text,uuid,text,integer) to service_role;
grant execute on function public.cfa_release_observations() to authenticated;
create function public.cfa_scheduler_status()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('lane',lane,'busy',leased_until>now(),'lastStarted',last_started_at,
  'lastFinished',last_finished_at,'lastOutcome',last_outcome,'elapsedMs',elapsed_ms) order by lane),'[]')
 from public.worker_scheduler_slots;
$$;
revoke all on function public.cfa_scheduler_status() from public,anon,authenticated,service_role;
grant execute on function public.cfa_scheduler_status() to service_role;
alter table public.media_render_profiles drop constraint media_render_profiles_id_check;
alter table public.media_render_profiles add check(id in ('landscape-720','portrait-720','square-720','landscape-1080','landscape-1080-5m'));
insert into public.media_render_profiles(id,enabled) values('landscape-1080-5m',false);

create or replace function public.cfa_request_profile_render(p_brand uuid,p_project uuid,p_timeline uuid,p_profile text,p_fps integer)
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
  extended boolean:=p_profile='landscape-1080-5m';
  max_source bigint:=case when p_profile='landscape-1080-5m' then 67108864 else 8388608 end;
begin
  if coalesce(p_profile,'') not in ('landscape-720','portrait-720','square-720','landscape-1080','landscape-1080-5m')
    or coalesce(p_fps,0) not in (24,25,30) or (extended and p_fps<>24) then raise exception 'Unsupported profile' using errcode='22023'; end if;
  if not exists(select 1 from public.media_render_profiles where id=p_profile and enabled)
    then raise exception 'Profile is disabled' using errcode='22023'; end if;
  output_width:=case when extended then 1920 else case p_profile when 'landscape-1080' then 1920 when 'landscape-720' then 1280 else 720 end end;
  output_height:=case when extended then 1080 else case p_profile when 'landscape-1080' then 1080 when 'portrait-720' then 1280 else 720 end end;
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor and bm.role in ('manager','creator')
    for share of b,bm,wm
  ) then raise exception 'Export authority is required' using errcode = '42501'; end if;
  if extended and not exists(select 1 from public.brands b join public.media_upload_policies p using(workspace_id) where b.id=p_brand)
    then raise exception 'Extended profile requires an approved workspace storage policy' using errcode='42501'; end if;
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
      and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes between 1 and max_source
      and (v.size_bytes<=8388608 or v.metadata->>'verification'='decoded')
      and v.mime_type in ('video/mp4','audio/wav','image/png','image/jpeg','image/webp');
  if coalesce(jsonb_array_length(input_sources),0)<>cardinality(source_ids) or (extended and (select sum((src->>'size')::bigint) from jsonb_array_elements(input_sources) src)>268435456)
    or not exists (
    select 1 from public.asset_versions where id=timeline.raw_master_version_id and mime_type='video/mp4'
  ) then raise exception 'A verified source is unavailable' using errcode='22023'; end if;

  input_plan:=jsonb_build_object('schema',1,'brand',p_brand,'project',p_project,'timeline',p_timeline,
    'master',timeline.raw_master_version_id,'language',timeline.language,'clips',timeline.tracks,'sources',input_sources,
    'profile',p_profile,'fps',p_fps,'width',output_width,'height',output_height,'maxDurationMs',case when extended then 300000 else 90000 end,
    'maxOutputBytes',case when extended then 33554432 else 8388608 end,'requestedBy',actor);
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

create function public.cfa_extended_render_ingest(p_export uuid,p_lease uuid,p_size bigint,p_checksum text,p_finalize boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare plan jsonb; brand uuid; scope uuid; asset public.asset_versions%rowtype; path text; quota bigint; used bigint; pending bigint;
begin
 select p.plan,p.brand_id,b.workspace_id into plan,brand,scope
 from public.render_plans p join public.render_execution e using(export_id)
 join public.brands b on b.id=p.brand_id and b.archived_at is null
 join public.exports x on x.id=p.export_id and x.status='processing'
 where p.export_id=p_export and p.plan->>'profile'='landscape-1080-5m' and e.stage='output_verified'
  and e.lease=p_lease and e.expires_at>clock_timestamp() for update of e;
 if not found or not public.cfa_ai_authorized(brand,(plan->>'requestedBy')::uuid,false)
   then raise exception 'Extended render lease unavailable' using errcode='42501'; end if;
 if coalesce(p_size,0) not between 1 and 33554432 or coalesce(p_checksum,'') !~ '^[a-f0-9]{64}$' or p_finalize is null
  then raise exception 'Invalid render artifact' using errcode='22023'; end if;
 perform 1 from public.workspaces where id=scope for update;
 select * into asset from public.asset_versions where id=p_export for update;
 if found then
  if asset.brand_id<>brand or asset.asset_id<>p_export or asset.mime_type<>'video/mp4'
     or asset.size_bytes is distinct from p_size or asset.checksum is distinct from p_checksum
     or asset.metadata->>'source' is distinct from 'extended_render'
    then raise exception 'Existing artifact differs from verified output' using errcode='23505'; end if;
  if p_finalize and asset.verified_at is null then
   update public.asset_versions set verified_at=now() where id=p_export returning * into asset;
  end if;
 elsif p_finalize then raise exception 'Render artifact reservation missing' using errcode='22023';
 else
  select max_workspace_bytes into quota from public.media_upload_policies where workspace_id=scope;
  select coalesce(sum(v.size_bytes+coalesce((v.metadata#>>'{derived,poster,bytes}')::bigint,0)+
    coalesce((v.metadata#>>'{derived,proxy,bytes}')::bigint,0)),0) into used
    from public.asset_versions v join public.brands b on b.id=v.brand_id where b.workspace_id=scope;
  select count(*)*70254592 into pending from public.media_upload_sessions where workspace_id=scope and state not in ('ready','purged');
  if quota is null or used+pending+p_size>quota then raise exception 'Workspace render storage unavailable' using errcode='23514'; end if;
  path:=brand::text||'/'||p_export::text||'/'||p_export::text||'/source.mp4';
  insert into public.media_assets(id,brand_id,name,category) values(p_export,brand,'Timeline '||p_export::text||'.mp4','video');
  insert into public.asset_versions(id,brand_id,asset_id,version_no,storage_path,mime_type,size_bytes,checksum,metadata)
   values(p_export,brand,p_export,1,path,'video/mp4',p_size,p_checksum,
    jsonb_build_object('verification','decoded','source','extended_render')) returning * into asset;
 end if;
 return jsonb_build_object('path',asset.storage_path,'verified',asset.verified_at is not null);
end;
$$;
revoke all on function public.cfa_extended_render_ingest(uuid,uuid,bigint,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cfa_extended_render_ingest(uuid,uuid,bigint,text,boolean) to service_role;
create function public.cfa_extended_render_heartbeat(p_export uuid,p_lease uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update public.render_execution e set expires_at=clock_timestamp()+interval '10 minutes',updated_at=clock_timestamp()
 from public.render_plans p join public.media_render_profiles r on r.id=p.plan->>'profile' and r.enabled
 where e.export_id=p_export and e.export_id=p.export_id and e.lease=p_lease and e.expires_at>clock_timestamp()
  and r.id='landscape-1080-5m' and e.stage in ('preparing_sources','rendering','output_verified')
  and public.cfa_ai_authorized(p.brand_id,(p.plan->>'requestedBy')::uuid,false);
 return found;
end;
$$;
revoke all on function public.cfa_extended_render_heartbeat(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_extended_render_heartbeat(uuid,uuid) to service_role;
commit;
