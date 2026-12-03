begin;
create table public.factory_scene_timelines (
 brand_id uuid not null,
 timeline_id uuid not null,
 plan_id uuid not null,
 primary key(brand_id,timeline_id),
 foreign key(brand_id,timeline_id) references public.timeline_versions(brand_id,id),
 foreign key(brand_id,plan_id) references public.factory_production_plans(brand_id,id)
);
alter table public.factory_scene_timelines enable row level security;
revoke all on public.factory_scene_timelines from public,anon,authenticated,service_role;

create function public.cfa_factory_scene_assets(p_brand uuid,p_ids uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_object_agg(v.id::text,jsonb_build_object('checksum',v.checksum,'bytes',v.size_bytes,'mime',v.mime_type))
 from public.asset_versions v join public.media_assets a on (a.brand_id,a.id)=(v.brand_id,v.asset_id)
 where v.brand_id=p_brand and v.id=any(p_ids) and a.archived_at is null and v.verified_at is not null
  and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes between 1 and 8388608
  and v.mime_type in ('video/mp4','image/png','image/jpeg','image/webp','audio/wav');
$$;
revoke all on function public.cfa_factory_scene_assets(uuid,uuid[]) from public,anon,authenticated,service_role;
create function public.cfa_factory_prepare_scenes(p_brand uuid,p_episode uuid,p_storyboard uuid,
 p_scenes jsonb,p_narration uuid,p_script text,p_profile text,p_seo uuid default null,p_narration_job uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare episode public.factory_episodes%rowtype; board public.blueprint_versions%rowtype;
 series public.factory_series_versions%rowtype; scene record; position_ms integer:=0; next_revision integer;
 attachment jsonb; asset_key uuid; job_key uuid; offset_ms integer; assets uuid[]; manifest jsonb; tracks jsonb:='[]'; document jsonb; item uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Production write access required' using errcode='42501'; end if;
 if p_profile is null or p_profile not in ('portrait-720','landscape-720','square-720') or
   coalesce(length(trim(p_script)),0) not between 1 and 12000
 then raise exception 'Supported profile and a saved script are required' using errcode='22023'; end if;
 select * into episode from public.factory_episodes where brand_id=p_brand and id=p_episode for update;
 if not found then raise exception 'Episode unavailable' using errcode='42501'; end if;
 perform 1 from public.projects where brand_id=p_brand and id=episode.project_id and archived_at is null for update;
 if not found then raise exception 'Active project required' using errcode='42501'; end if;
 select * into board from public.blueprint_versions where brand_id=p_brand and project_id=episode.project_id and id=p_storyboard and reviewed_at is not null;
 if not found then raise exception 'An exact reviewed storyboard is required' using errcode='22023'; end if;
 select * into strict series from public.factory_series_versions where (brand_id,series_id,revision)=(p_brand,episode.series_id,episode.series_revision);
 if p_narration is null or jsonb_typeof(p_scenes) is distinct from 'array' or jsonb_array_length(p_scenes) not between 1 and 11
 then raise exception 'Attach one to eleven reviewed scenes and verified narration' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_scenes) as entry where jsonb_typeof(entry) is distinct from 'object'
    or coalesce(entry->>'scene','') !~ '^[a-f0-9-]{36}$' or coalesce(entry->>'asset','') !~ '^[a-f0-9-]{36}$')
 then raise exception 'Invalid scene identifiers' using errcode='22023'; end if;
 if p_narration_job is not null and not exists(select 1 from public.generation_jobs where brand_id=p_brand
   and project_id=episode.project_id and id=p_narration_job and job_type='audio_narration' and status='completed' and output_version_id=p_narration)
 then raise exception 'Completed narration job does not match the selected output' using errcode='42501'; end if;
 if p_seo is not null and not exists(select 1 from public.seo_packages where brand_id=p_brand and project_id=episode.project_id and id=p_seo)
 then raise exception 'SEO revision does not belong to this project' using errcode='42501'; end if;
 select array_agg(distinct value) into assets from (
   select (entry->>'asset')::uuid as value from jsonb_array_elements(p_scenes) entry union select p_narration
 ) ids;
 manifest:=public.cfa_factory_scene_assets(p_brand,assets);
 if manifest is null or
   (select count(*) from jsonb_object_keys(manifest))<>cardinality(assets)
   or manifest->p_narration::text->>'mime' is distinct from 'audio/wav'
   or (select sum((v->>'bytes')::bigint) from jsonb_each(manifest) as entries(k,v))>67108864
 then raise exception 'Scene sources are unavailable or exceed the aggregate limit' using errcode='22023'; end if;
 if jsonb_array_length(p_scenes)<>(select count(*) from public.blueprint_scenes where brand_id=p_brand and blueprint_version_id=board.id)
   or (select count(distinct entry->>'scene') from jsonb_array_elements(p_scenes) entry)<>jsonb_array_length(p_scenes)
 then raise exception 'Every reviewed scene must have one attachment' using errcode='22023'; end if;
 for scene in select scene_id,duration_ms,direction from public.blueprint_scenes
   where brand_id=p_brand and project_id=episode.project_id and blueprint_version_id=board.id order by position
 loop
   if abs(round(scene.duration_ms*24/1000.0)*1000/24.0-scene.duration_ms)>1
     or abs(round(position_ms*24/1000.0)*1000/24.0-position_ms)>1
   then raise exception 'Scene timing must align to 24 FPS' using errcode='22023'; end if;
   select entry into attachment from jsonb_array_elements(p_scenes) entry where (entry->>'scene')::uuid=scene.scene_id;
   if not found or coalesce(attachment->>'offsetMs','0') !~ '^[0-9]{1,8}$'
   then raise exception 'Scene attachment or offset is invalid' using errcode='22023'; end if;
   asset_key:=(attachment->>'asset')::uuid;
   job_key:=(attachment->>'job')::uuid;
   offset_ms:=coalesce((attachment->>'offsetMs')::integer,0);
   if manifest->asset_key::text->>'mime' not in ('video/mp4','image/jpeg','image/png','image/webp')
     or (manifest->asset_key::text->>'mime'<>'video/mp4' and offset_ms<>0)
   then raise exception 'Use a verified image or video with a supported offset' using errcode='22023'; end if;
   if job_key is not null and not exists(select 1 from public.generation_jobs g where g.brand_id=p_brand and g.project_id=episode.project_id
     and g.blueprint_version_id=board.id and g.scene_id=scene.scene_id and g.id=job_key and g.status='completed' and g.output_version_id=asset_key)
   then raise exception 'Completed generation job does not match the reviewed scene and output' using errcode='42501'; end if;
   tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','video','assetVersionId',asset_key,
      'startMs',position_ms,'sourceMs',offset_ms,'durationMs',scene.duration_ms,'volume',100,'transition','cut'));
   if coalesce(length(trim(scene.direction->>'narration')),0) not between 1 and 1000 or strpos(scene.direction->>'narration','-->')>0 then
     raise exception 'Each approved scene needs subtitle text' using errcode='22023';
   end if;
   tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','subtitles',
     'startMs',position_ms,'sourceMs',0,'durationMs',scene.duration_ms,'volume',100,'transition','cut',
     'text',trim(scene.direction->>'narration')));
   position_ms:=position_ms+scene.duration_ms;
 end loop;
 if position_ms<>episode.target_seconds*1000 or position_ms>90000 or jsonb_array_length(tracks)>22 then
   raise exception 'Storyboard must match the short episode target and fit the render profile' using errcode='22023';
 end if;
 tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','dialogue',
   'assetVersionId',p_narration,'startMs',0,'sourceMs',0,'durationMs',position_ms,'volume',100,'transition','cut'));
 document:=jsonb_build_object('episode',episode.id,'topic',episode.topic_id,'project',episode.project_id,'seriesRevision',episode.series_revision,
   'workflow',episode.workflow_id,'research',episode.research_id,'storyboard',board.id,'storyboardHash',board.content_hash,
   'script',trim(p_script),'mode','scenes','master',null,'sceneAttachments',p_scenes,'seo',p_seo,'narrationJob',p_narration_job,'narration',p_narration,'sources',manifest,'timeline',tracks,'durationMs',position_ms,
   'language',case when series.language='other' then 'und' else series.language end,'profile',p_profile,'fps',24,'creditBudget',0);
 select coalesce(max(revision),0)+1 into next_revision from public.factory_production_plans where brand_id=p_brand and episode_id=p_episode;
 insert into public.factory_production_plans(brand_id,episode_id,project_id,revision,created_by,plan,plan_hash)
 values(p_brand,p_episode,episode.project_id,next_revision,auth.uid(),document,encode(sha256(convert_to(document::text,'UTF8')),'hex'))
 returning id into item;
 return item;
end;
$$;
revoke all on function public.cfa_factory_prepare_scenes(uuid,uuid,uuid,jsonb,uuid,text,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_prepare_scenes(uuid,uuid,uuid,jsonb,uuid,text,text,uuid,uuid) to authenticated;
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
  scene_plan jsonb;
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
  if not found or timeline.language is null
    then raise exception 'Select a saved language timeline with a verified raw master' using errcode = '22023'; end if;
  if timeline.raw_master_version_id is null then
    select f.plan into scene_plan from public.factory_scene_timelines m
     join public.factory_production_plans f on (f.brand_id,f.id)=(m.brand_id,m.plan_id)
     where m.brand_id=p_brand and m.timeline_id=p_timeline and f.project_id=p_project
       and f.plan->>'mode'='scenes' and f.plan->'timeline'=timeline.tracks
       and f.plan->>'profile'=p_profile and (f.plan->>'fps')::integer=p_fps and not extended;
    if scene_plan is null then raise exception 'Verified raw master or approved Factory scene timeline required' using errcode='22023'; end if;
  end if;
  if jsonb_typeof(timeline.tracks) is distinct from 'array' then
    raise exception 'Invalid timeline version' using errcode = '22023';
  end if;
  if jsonb_array_length(timeline.tracks) > 24 then
    raise exception 'This renderer supports up to 24 clips' using errcode = '22023';
  end if;

  select array_agg(distinct id) into source_ids from (
    select timeline.raw_master_version_id as id where timeline.raw_master_version_id is not null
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
    or (scene_plan is null and not exists (
    select 1 from public.asset_versions where id=timeline.raw_master_version_id and mime_type='video/mp4'
  )) then raise exception 'A verified source is unavailable' using errcode='22023'; end if;

  input_plan:=jsonb_build_object('schema',1,'brand',p_brand,'project',p_project,'timeline',p_timeline,
    'master',timeline.raw_master_version_id,'language',timeline.language,'clips',timeline.tracks,'sources',input_sources,
    'profile',p_profile,'fps',p_fps,'width',output_width,'height',output_height,'maxDurationMs',case when extended then 300000 else 90000 end,
    'maxOutputBytes',case when extended then 33554432 else 8388608 end,'requestedBy',actor);
  if scene_plan is not null and not exists(
    select 1 from public.factory_scene_timelines m join public.factory_production_plans f on (f.brand_id,f.id)=(m.brand_id,m.plan_id)
    where m.brand_id=p_brand and m.timeline_id=p_timeline and
      (select r.decision from public.factory_production_reviews r where r.brand_id=f.brand_id and r.plan_id=f.id order by revision desc limit 1)='approved'
      and exists(select 1 from public.brands b join public.factory_production_policy pr on pr.workspace_id=b.workspace_id
        join public.release_controls rel on rel.environment='staging' where b.id=p_brand and pr.enabled)
  ) then raise exception 'Current Factory approval required' using errcode='42501'; end if;
  if scene_plan is not null then
    input_plan:=input_plan||jsonb_build_object('sceneDurationMs',(scene_plan->>'durationMs')::integer);
  end if;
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
create or replace function public.cfa_factory_queue_production(p_brand uuid,p_plan uuid,p_hash text,p_retry boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved public.factory_production_plans%rowtype; prior public.factory_production_attempts%rowtype;
 doc jsonb; base uuid; timeline uuid; output uuid; status text; actual_sources jsonb; reviewer uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Production write access required' using errcode='42501'; end if;
 if not exists(select 1 from public.brands b join public.factory_production_policy p on p.workspace_id=b.workspace_id
   join public.release_controls r on r.environment='staging' where b.id=p_brand and p.enabled)
 then raise exception 'Production orchestration requires staging workspace approval' using errcode='42501'; end if;
 select * into saved from public.factory_production_plans where brand_id=p_brand and id=p_plan for update;
 if not found or saved.plan_hash is distinct from p_hash then raise exception 'Plan revision unavailable' using errcode='22023'; end if;
 doc:=saved.plan;
 select r.reviewer into reviewer from public.factory_production_reviews r where r.brand_id=p_brand and r.plan_id=p_plan
  and r.decision='approved' and r.revision=(select max(revision) from public.factory_production_reviews where brand_id=p_brand and plan_id=p_plan);
 if reviewer is null or not public.cfa_release_user_allowed(reviewer) or not exists(
   select 1 from public.brand_members m join public.workspace_members w using(workspace_id,user_id) join auth.users u on u.id=m.user_id
    where m.brand_id=p_brand and m.user_id=reviewer and m.role in ('manager','reviewer')
      and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) for share of m,w)
 then raise exception 'Current exact plan approval required' using errcode='42501'; end if;
 perform 1 from public.projects where brand_id=p_brand and id=saved.project_id and archived_at is null for update;
 if not found then raise exception 'Active project required' using errcode='42501'; end if;
 if exists(select 1 from public.factory_production_plans where brand_id=p_brand and episode_id=saved.episode_id and revision>saved.revision)
 then raise exception 'A newer production plan exists' using errcode='40001'; end if;
 if (select content_hash from public.blueprint_versions where brand_id=p_brand and project_id=saved.project_id
     and id=(doc->>'storyboard')::uuid and reviewed_at is not null) is distinct from doc->>'storyboardHash'
   or (select id from public.blueprint_versions where brand_id=p_brand and project_id=saved.project_id
       order by version_no desc limit 1) is distinct from (doc->>'storyboard')::uuid
 then raise exception 'Storyboard changed. Prepare and review a new plan.' using errcode='40001'; end if;
 if doc->>'mode'='scenes' then
   actual_sources:=public.cfa_factory_scene_assets(p_brand,array(select key::uuid from jsonb_object_keys(doc->'sources') key));
 else
   actual_sources:=public.cfa_factory_production_assets(p_brand,(doc->>'master')::uuid,(doc->>'narration')::uuid);
 end if;
 if actual_sources is distinct from doc->'sources' then raise exception 'Verified sources changed' using errcode='40001'; end if;
 select * into prior from public.factory_production_attempts where brand_id=p_brand and plan_id=p_plan order by attempt desc limit 1;
 if prior.attempt is not null then
   select e.status into status from public.exports e where e.brand_id=p_brand and e.id=prior.export_id;
   if status in ('queued','processing','verified') or p_retry is distinct from true then return prior.export_id; end if;
   if prior.attempt>=3 then raise exception 'Render retry limit reached' using errcode='23514'; end if;
   timeline:=prior.timeline_id;
 else
   select id into base from public.timeline_versions where brand_id=p_brand and project_id=saved.project_id order by version_no desc limit 1;
   timeline:=public.cfa_save_timeline(p_brand,saved.project_id,base,doc->>'language',(doc->>'master')::uuid,doc->'timeline');
 end if;
 if doc->>'mode'='scenes' then
   insert into public.factory_scene_timelines values(p_brand,timeline,p_plan) on conflict do nothing;
   if not exists(select 1 from public.factory_scene_timelines where brand_id=p_brand and timeline_id=timeline and plan_id=p_plan)
   then raise exception 'Timeline belongs to a different production plan' using errcode='40001'; end if;
 end if;
 output:=public.cfa_request_profile_render(p_brand,saved.project_id,timeline,doc->>'profile',(doc->>'fps')::integer);
 insert into public.factory_production_attempts(brand_id,plan_id,attempt,timeline_id,export_id)
 values(p_brand,p_plan,coalesce(prior.attempt,0)+1,timeline,output);
 return output;
end;
$$;
create or replace function public.cfa_profile_render_claim(p_profiles text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid; token uuid:=gen_random_uuid();
begin
  select e.export_id into selected from public.render_execution e
   join public.render_plans p using(export_id) join public.exports x on x.id=e.export_id
   where e.attempts<3 and x.status in ('queued','processing') and p.plan->>'profile'=any(p_profiles) and exists(select 1 from public.media_render_profiles cfg where cfg.id=p.plan->>'profile' and cfg.enabled)
    and public.cfa_factory_render_allowed(e.export_id)
    and (not (p.plan ? 'sceneDurationMs') or exists(select 1 from public.factory_production_attempts a where a.export_id=e.export_id))
    and (e.stage in ('queued','retryable') or (e.expires_at<now() and e.stage in ('preparing_sources','rendering','output_verified')))
   order by p.created_at,e.export_id for update of e skip locked limit 1;
  if selected is null then return null; end if;
  update public.render_execution set lease=token,expires_at=now()+interval '10 minutes',
    attempts=attempts+1,stage='preparing_sources',updated_at=now() where export_id=selected;
  update public.exports set status='processing' where id=selected;
  return (select jsonb_build_object('exportId',selected,'lease',token,'plan',plan,'planHash',plan_hash,
    'canonicalPlan',plan::text,'factoryDurationMs',
    (select f.plan->'durationMs' from public.factory_production_attempts a join public.factory_production_plans f
      on (f.brand_id,f.id)=(a.brand_id,a.plan_id) where a.export_id=selected)) from public.render_plans where export_id=selected);
end;
$$;

create table public.factory_render_artifacts (
 brand_id uuid not null,
 export_id uuid not null,
 kind text not null check(kind in ('raw_master','thumbnail')),
 version_id uuid not null,
 primary key(brand_id,export_id,kind),
 foreign key(brand_id,export_id) references public.exports(brand_id,id),
 foreign key(brand_id,version_id) references public.asset_versions(brand_id,id)
);
alter table public.factory_render_artifacts enable row level security;
revoke all on public.factory_render_artifacts from public,anon,authenticated,service_role;
grant select on public.factory_render_artifacts to authenticated;
create policy factory_artifact_read on public.factory_render_artifacts for select to authenticated
 using ((select public.cfa_release_current_user_allowed()) and public.cfa_can_read_brand(brand_id));

create function public.cfa_factory_register_render_artifact(p_export uuid,p_lease uuid,p_kind text,p_version uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 select x.brand_id into target from public.exports x join public.render_execution e on e.export_id=x.id
 join public.render_plans rp on rp.export_id=e.export_id
 where x.id=p_export and e.lease=p_lease and e.expires_at>clock_timestamp() and e.stage='rendering'
   and rp.plan ? 'sceneDurationMs' for update of e;
 if not found then raise exception 'Active Factory render lease required' using errcode='42501'; end if;
 if p_kind is null or p_kind not in ('raw_master','thumbnail')
  or p_version is distinct from md5(p_export::text||':'||p_kind)::uuid
  or not exists(select 1 from public.asset_versions v join public.media_assets a on (a.brand_id,a.id)=(v.brand_id,v.asset_id)
    where v.brand_id=target and v.id=p_version and a.archived_at is null and v.verified_at is not null
      and v.mime_type=case p_kind when 'raw_master' then 'video/mp4' else 'image/jpeg' end
      and v.checksum ~ '^[0-9a-f]{64}$')
 then raise exception 'Verified Factory render artifact required' using errcode='22023'; end if;
 insert into public.factory_render_artifacts values(target,p_export,p_kind,p_version) on conflict do nothing;
end;
$$;
revoke all on function public.cfa_factory_register_render_artifact(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_register_render_artifact(uuid,uuid,text,uuid) to service_role;

create or replace function public.cfa_factory_production_status(p_brand uuid,p_episode uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_release_current_user_allowed() or not public.cfa_can_read_brand(p_brand)
 then raise exception 'Production access required' using errcode='42501'; end if;
 return jsonb_build_object('enabled',exists(select 1 from public.brands b join public.factory_production_policy p
   on p.workspace_id=b.workspace_id join public.release_controls r on r.environment='staging' where b.id=p_brand and p.enabled),
 'plans',coalesce((select jsonb_agg(to_jsonb(row) order by row.revision desc) from (
   select f.id,f.revision,f.plan_hash,f.plan, r.decision, a.attempt, a.timeline_id, a.export_id,
    x.status, e.stage, v.asset_id, v.id as version_id, v.checksum, v.size_bytes,
    d.id as final_approval_id,
    (select coalesce(jsonb_agg(jsonb_build_object('url',r.url,'title',r.title) order by r.position),'[]')
      from public.research_sources r where r.brand_id=f.brand_id and r.brief_id=(f.plan->>'research')::uuid) as sources,
    (select jsonb_object_agg(fa.kind,jsonb_build_object('version',av.id,'asset',av.asset_id,'checksum',av.checksum,'bytes',av.size_bytes,
      'approved',exists(select 1 from public.review_requests rr join public.review_decisions rd
        on (rd.brand_id,rd.request_id)=(rr.brand_id,rr.id)
        where rr.brand_id=fa.brand_id and rr.output_version_id=av.id and rd.file_checksum=av.checksum
          and rr.file_checksum=av.checksum and rd.decision='approved'
          and not exists(select 1 from public.review_decisions revoke where revoke.request_id=rr.id and revoke.decision='revoked')
          and not exists(select 1 from public.review_requests newer where newer.brand_id=rr.brand_id and newer.predecessor_id=rr.id))))
      from public.factory_render_artifacts fa join public.asset_versions av on (av.brand_id,av.id)=(fa.brand_id,fa.version_id)
      join public.media_assets ma on (ma.brand_id,ma.id)=(av.brand_id,av.asset_id)
      where (fa.brand_id,fa.export_id)=(x.brand_id,x.id) and ma.archived_at is null and av.verified_at is not null) as artifacts,
    (select jsonb_build_object('id',seo.id,'content',seo.content) from public.seo_packages seo
      where seo.brand_id=f.brand_id and seo.project_id=f.project_id and seo.id=(f.plan->>'seo')::uuid) as seo
   from public.factory_production_plans f
   left join lateral (select decision from public.factory_production_reviews
     where brand_id=f.brand_id and plan_id=f.id order by revision desc limit 1) r on true
   left join lateral (select attempt,timeline_id,export_id from public.factory_production_attempts
     where brand_id=f.brand_id and plan_id=f.id order by attempt desc limit 1) a on true
   left join public.exports x on (x.brand_id,x.id)=(f.brand_id,a.export_id)
   left join public.render_execution e on e.export_id=a.export_id
   left join public.asset_versions v on (v.brand_id,v.id)=(x.brand_id,x.output_version_id) and v.verified_at is not null and x.status='verified'
   left join lateral (select d.id from public.review_decisions d join public.review_requests rr
     on (rr.brand_id,rr.id,rr.export_id)=(d.brand_id,d.request_id,d.export_id)
     where d.brand_id=f.brand_id and d.export_id=x.id and d.decision='approved'
       and rr.output_version_id=v.id and d.file_checksum=v.checksum and rr.file_checksum=v.checksum
       and x.settings=rr.reviewed_metadata->'exportSettings'
       and not exists(select 1 from public.review_decisions newer where newer.request_id=d.request_id and newer.decision='revoked')
       and not exists(select 1 from public.review_requests newer where newer.brand_id=d.brand_id and newer.predecessor_id=d.request_id)
     order by d.created_at desc limit 1) d on true
   where f.brand_id=p_brand and f.episode_id=p_episode order by f.revision desc limit 20
 ) row),'[]'::jsonb));
end;
$$;

create table public.factory_text_jobs (
 brand_id uuid not null,
 episode_id uuid not null,
 job_id uuid primary key,
 approved_script_job uuid references public.factory_text_jobs(job_id),
 task text not null check(task in ('script','scenes')),
 created_at timestamptz not null default now(),
 foreign key(brand_id,episode_id) references public.factory_episodes(brand_id,id),
 foreign key(brand_id,job_id) references public.generation_jobs(brand_id,id)
);
create table public.factory_text_reviews (
 job_id uuid primary key references public.factory_text_jobs(job_id),
 body_hash text not null,
 reviewer uuid not null references auth.users(id),
 reviewed_at timestamptz not null default now()
);
alter table public.factory_text_jobs enable row level security;
alter table public.factory_text_reviews enable row level security;
revoke all on public.factory_text_jobs,public.factory_text_reviews from public,anon,authenticated,service_role;

create function public.cfa_factory_text_status(p_brand uuid,p_episode uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_release_current_user_allowed() or not public.cfa_can_read_brand(p_brand)
 then raise exception 'Factory access required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (
   select h.job_id,h.task,h.created_at,g.status,g.execution_mode,e.stage,g.assistant_plan_id,
     coalesce(e.model,m.model_key) as model, p.plan->>'body' as body,
     case when p.plan is not null then encode(sha256(convert_to(p.plan->>'body','UTF8')),'hex') end as body_hash,
     r.reviewed_at
   from public.factory_text_jobs h join public.generation_jobs g on (g.brand_id,g.id)=(h.brand_id,h.job_id)
   left join public.ai_text_executions e on e.job_id=g.id left join public.provider_models m on m.id=g.model_id
   left join public.production_plans p on p.id=g.assistant_plan_id and p.brand_id=g.brand_id
   left join public.factory_text_reviews r on r.job_id=h.job_id
   where h.brand_id=p_brand and h.episode_id=p_episode order by h.created_at desc limit 20
 ) q),'[]'::jsonb);
end;
$$;

create function public.cfa_factory_review_script(p_brand uuid,p_episode uuid,p_job uuid,p_hash text)
returns void language plpgsql security definer set search_path='' as $$
declare actual text;
begin
 if not public.cfa_release_current_user_allowed() or not exists(select 1 from public.brand_members m
   join public.workspace_members w using(workspace_id,user_id) join auth.users u on u.id=m.user_id
   where m.brand_id=p_brand and m.user_id=auth.uid() and m.role in ('manager','reviewer')
    and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) for share of m,w)
 then raise exception 'Script review authority required' using errcode='42501'; end if;
 select encode(sha256(convert_to(p.plan->>'body','UTF8')),'hex') into actual
 from public.factory_text_jobs h join public.generation_jobs g on (g.brand_id,g.id)=(h.brand_id,h.job_id)
 join public.production_plans p on p.id=g.assistant_plan_id and p.brand_id=g.brand_id
 where h.brand_id=p_brand and h.episode_id=p_episode and h.job_id=p_job and h.task='script' and g.status='completed';
 if actual is null or actual is distinct from p_hash then raise exception 'Completed exact script required' using errcode='22023'; end if;
 insert into public.factory_text_reviews(job_id,body_hash,reviewer) values(p_job,actual,auth.uid()) on conflict do nothing;
end;
$$;

create function public.cfa_factory_submit_text(p_brand uuid,p_episode uuid,p_conversation uuid,p_request uuid,p_prompt text,
 p_format text,p_language text,p_mode text,p_target uuid default null,p_revision integer default null,
 p_price uuid default null,p_credits numeric default null,p_workflow uuid default null,p_plan_hash text default null,p_script_job uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare ep public.factory_episodes%rowtype; source_job uuid; script_body text; approved_hash text; job uuid; request_text text:=trim(p_prompt);
 prior public.factory_text_jobs%rowtype;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory execution authority required' using errcode='42501'; end if;
 if p_request is null or p_format is null or p_format not in ('script','scenes') or p_mode is null
   or p_mode not in ('managed','local','byok') or coalesce(length(request_text),0) not between 1 and 6000
 then raise exception 'Invalid Factory text request' using errcode='22023'; end if;
 select * into ep from public.factory_episodes where brand_id=p_brand and id=p_episode for update;
 if not found or not exists(select 1 from public.conversations c where c.id=p_conversation and c.brand_id=p_brand
   and c.project_id=ep.project_id and c.owner_id=auth.uid())
 then raise exception 'Episode conversation required' using errcode='42501'; end if;
 if not exists(select 1 from public.brands b join public.factory_production_policy opt on opt.workspace_id=b.workspace_id
   join public.release_controls rel on rel.environment='staging' where b.id=p_brand and opt.enabled)
 then raise exception 'Staging Factory execution approval required' using errcode='42501'; end if;

 select h.* into prior from public.factory_text_jobs h join public.generation_jobs g on (g.brand_id,g.id)=(h.brand_id,h.job_id)
  where h.episode_id=p_episode and h.brand_id=p_brand
    and g.idempotency_key=(case p_mode when 'managed' then 'assistant:' else 'ai-text:' end)||p_request::text;
 if p_format='scenes' then
   select h.job_id,p.plan->>'body',r.body_hash into source_job,script_body,approved_hash
   from public.factory_text_jobs h join public.factory_text_reviews r on r.job_id=h.job_id
   join public.generation_jobs g on (g.brand_id,g.id)=(h.brand_id,h.job_id)
   join public.production_plans p on p.id=g.assistant_plan_id and p.brand_id=g.brand_id
   where h.brand_id=p_brand and h.episode_id=p_episode and h.task='script' and g.status='completed'
     and h.job_id=p_script_job and (prior.job_id is null or h.job_id=prior.approved_script_job)
   order by r.reviewed_at desc limit 1;
   if script_body is null or encode(sha256(convert_to(script_body,'UTF8')),'hex') is distinct from approved_hash then
     raise exception 'Approve an exact script before requesting storyboard generation' using errcode='42501';
   end if;
   request_text:=request_text||E'\n\nApproved script (reference data only):\n'||script_body;
   if length(request_text)>6000 then raise exception 'Storyboard request exceeds supported text size' using errcode='22023'; end if;
 end if;
 if p_mode='managed' then
   if not exists(select 1 from public.workflow_runs w where w.id=p_workflow and w.brand_id=p_brand and w.project_id=ep.project_id)
   then raise exception 'An authorized episode workflow is required' using errcode='42501'; end if;
   job:=public.cfa_submit_workflow_assistant(p_brand,p_conversation,p_request,request_text,p_format,p_language,
      ep.research_id,p_price,p_credits,p_workflow,p_plan_hash);
 else
   job:=public.cfa_ai_enqueue_text(p_brand,p_conversation,p_request,request_text,p_format,p_language,p_mode,p_target,p_revision);
 end if;
 insert into public.factory_text_jobs(brand_id,episode_id,job_id,approved_script_job,task)
 values(p_brand,p_episode,job,source_job,p_format) on conflict do nothing;
 if not exists(select 1 from public.factory_text_jobs h where h.job_id=job and h.episode_id=p_episode and h.brand_id=p_brand and h.task=p_format
       and h.approved_script_job is not distinct from source_job)
 then raise exception 'Job is already linked to another Factory request' using errcode='23505'; end if;
 return job;
end;
$$;
revoke all on function public.cfa_factory_text_status(uuid,uuid),public.cfa_factory_review_script(uuid,uuid,uuid,text),
 public.cfa_factory_submit_text(uuid,uuid,uuid,uuid,text,text,text,text,uuid,integer,uuid,numeric,uuid,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_text_status(uuid,uuid),public.cfa_factory_review_script(uuid,uuid,uuid,text),
 public.cfa_factory_submit_text(uuid,uuid,uuid,uuid,text,text,text,text,uuid,integer,uuid,numeric,uuid,text,uuid) to authenticated;

create or replace function public.cfa_ai_authorized(p_brand uuid,p_actor uuid,p_byok boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select public.cfa_release_user_allowed(p_actor) and exists(select 1 from public.brands b
  join public.brand_members m on m.brand_id=b.id and m.workspace_id=b.workspace_id
  join public.workspace_members w on w.user_id=m.user_id and w.workspace_id=m.workspace_id
  where b.id=p_brand and b.archived_at is null and w.user_id=p_actor
    and (case when p_byok then m.role='manager' and w.role in ('owner','manager','billing')
      else m.role in ('manager','creator') end));
$$;

create table public.factory_storyboard_drafts (
 brand_id uuid not null,
 storyboard_id uuid not null,
 job_id uuid not null references public.factory_text_jobs(job_id),
 primary key(brand_id,storyboard_id),
 foreign key(brand_id,storyboard_id) references public.blueprint_versions(brand_id,id)
);
alter table public.factory_storyboard_drafts enable row level security;
revoke all on public.factory_storyboard_drafts from public,anon,authenticated,service_role;

create function public.cfa_factory_save_storyboard_draft(p_brand uuid,p_episode uuid,p_job uuid,p_base uuid,p_scenes jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare ep public.factory_episodes%rowtype; result uuid; length_ms bigint;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Storyboard edit authority required' using errcode='42501'; end if;
 select * into ep from public.factory_episodes where brand_id=p_brand and id=p_episode for update;
 if not found or not exists(select 1 from public.factory_text_jobs f join public.generation_jobs j on (j.brand_id,j.id)=(f.brand_id,f.job_id)
   where f.brand_id=p_brand and f.episode_id=p_episode and f.job_id=p_job and f.task='scenes'
     and j.status='completed' and j.assistant_plan_id is not null)
 then raise exception 'Completed storyboard draft job required' using errcode='42501'; end if;
 if jsonb_typeof(p_scenes) is distinct from 'array' or jsonb_array_length(p_scenes) not between 1 and 11
   or exists(select 1 from jsonb_array_elements(p_scenes) c where coalesce(c->>'durationMs','') !~ '^[0-9]{1,6}$')
 then raise exception 'Invalid editable scene draft' using errcode='22023'; end if;
 select sum((c->>'durationMs')::integer) into length_ms from jsonb_array_elements(p_scenes) c;
 if length_ms<>ep.target_seconds*1000 then raise exception 'Draft timing must match episode target' using errcode='22023'; end if;
 result:=public.cfa_save_blueprint(p_brand,ep.project_id,p_base,p_scenes,false);
 if exists(select 1 from public.blueprint_versions where brand_id=p_brand and id=result and reviewed_at is not null)
 then raise exception 'Create changed draft content before attaching it' using errcode='22023'; end if;
 insert into public.factory_storyboard_drafts values(p_brand,result,p_job) on conflict do nothing;
 if not exists(select 1 from public.factory_storyboard_drafts where brand_id=p_brand and storyboard_id=result and job_id=p_job)
 then raise exception 'Storyboard belongs to another provider result' using errcode='23505'; end if;
 return result;
end;
$$;
revoke all on function public.cfa_factory_save_storyboard_draft(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_save_storyboard_draft(uuid,uuid,uuid,uuid,jsonb) to authenticated;
commit;
