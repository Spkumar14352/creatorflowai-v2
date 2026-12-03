begin;

-- Explicit actor variants are private. Normal RPCs continue to use the authenticated actor.

create function public.cfa_write_project_as(p_actor uuid,p_brand_id uuid,p_action text,p_project_id uuid,p_name text,p_content_type text,p_brief jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := p_actor;
  role_name text;
  project_key uuid;
begin
  select member.role into role_name
    from public.brand_members member
    join public.workspace_members workspace_member using (workspace_id, user_id)
    join public.brands brand on brand.id = member.brand_id and brand.workspace_id = member.workspace_id
    where member.brand_id = p_brand_id and member.user_id = actor and brand.archived_at is null
    for share of member, workspace_member, brand;
  if role_name is null or role_name not in ('manager', 'creator') then
    raise exception 'Project write access is required' using errcode = '42501';
  end if;

  if p_action is null or p_action not in ('create', 'update', 'archive', 'restore') or
     ((p_action = 'create') <> (p_project_id is null)) then
    raise exception 'Invalid project operation' using errcode = '22023';
  end if;

  if p_action in ('create', 'update') then
    if coalesce(length(trim(p_name)), 0) not between 1 and 120 or
       p_content_type is null or p_content_type not in
         ('short_video', 'long_video', 'documentary', 'image', 'thumbnail', 'carousel', 'audio') or
       p_brief is null or pg_catalog.jsonb_typeof(p_brief) <> 'object' or length(p_brief::text) > 16000 or
       coalesce(pg_catalog.jsonb_typeof(p_brief->'description'), '') <> 'string' or
       coalesce(pg_catalog.jsonb_typeof(p_brief->'language'), '') <> 'string' or
       length(p_brief->>'description') > 3000 or
       p_brief->>'language' not in ('en', 'te', 'hi', 'ta', 'other') then
      raise exception 'Invalid project name, format or brief' using errcode = '22023';
    end if;
  end if;

  if p_action = 'create' then
    insert into public.projects(brand_id, name, content_type, brief, created_by)
      values (p_brand_id, trim(p_name), p_content_type,
        pg_catalog.jsonb_build_object('description', p_brief->>'description', 'language', p_brief->>'language'), actor)
      returning id into project_key;
  elsif p_action = 'update' then
    update public.projects set name = trim(p_name), content_type = p_content_type,
      brief = brief || pg_catalog.jsonb_build_object('description', p_brief->>'description', 'language', p_brief->>'language')
      where id = p_project_id and brand_id = p_brand_id and archived_at is null
      returning id into project_key;
  else
    update public.projects set archived_at = case when p_action = 'archive' then coalesce(archived_at, now()) else null end
      where id = p_project_id and brand_id = p_brand_id
      returning id into project_key;
  end if;

  if project_key is null then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;
  return project_key;
end;
$$;

revoke all on function public.cfa_write_project_as(uuid,uuid,text,uuid,text,text,jsonb) from public,anon,authenticated,service_role;

create or replace function public.cfa_write_project(
  p_brand_id uuid, p_action text, p_project_id uuid default null,
  p_name text default null, p_content_type text default null, p_brief jsonb default null
) returns uuid language sql security definer set search_path='' as $$
 select public.cfa_write_project_as(auth.uid(),p_brand_id,p_action,p_project_id,p_name,p_content_type,p_brief);
$$;

create function public.cfa_save_research_as(p_actor uuid,p_brand uuid,p_project uuid,p_base uuid,p_request uuid,p_topic text,p_language text,p_notes jsonb,p_sources jsonb,p_seo jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  previous public.research_briefs%rowtype;
  repeated public.research_briefs%rowtype;
  series_key uuid;
  item jsonb;
  saved_ordinal integer := 0;
  observation timestamptz;
  seo_version integer;
begin
  if (case when p_actor=auth.uid() then public.cfa_creative_writer(p_brand,false) is null else not public.cfa_factory_can_edit(p_brand,p_actor) end)
  then raise exception 'Research write authority required' using errcode='42501'; end if;
  if p_request is null or coalesce(length(trim(p_topic)),0) not between 1 and 180
    or coalesce(p_language,'') !~ '^[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$'
    or jsonb_typeof(p_notes) is distinct from 'object' or length(p_notes::text) > 30000
    or jsonb_typeof(p_sources) is distinct from 'array' or length(p_sources::text) > 90000
  then raise exception 'Invalid research draft' using errcode='22023'; end if;
  if jsonb_array_length(p_sources) > 20 or exists (
    select 1 from jsonb_each(p_notes)
    where key not in ('platform','region','audience','goal','opportunities','keywords','intent','competitors')
      or jsonb_typeof(value)<>'string' or length(value #>> '{}')>5000
  ) then raise exception 'Invalid research fields' using errcode='22023'; end if;

  if p_seo is not null then
    if p_project is null or jsonb_typeof(p_seo) is distinct from 'object' or length(p_seo::text)>40000
       or coalesce(length(trim(p_seo->>'title')),0) not between 1 and 180
    then raise exception 'SEO packages require a project and title' using errcode='22023'; end if;
    if exists (select 1 from jsonb_each(p_seo)
      where key not in ('title','description','hook','hashtags','tags','outline','thumbnail')
        or jsonb_typeof(value)<>'string' or length(value #>> '{}')>10000)
    then raise exception 'Invalid SEO fields' using errcode='22023'; end if;
  end if;

  if p_project is not null then
    perform 1 from public.projects where id=p_project and brand_id=p_brand and archived_at is null for update;
    if not found then raise exception 'Project is unavailable' using errcode='P0002'; end if;
  end if;

  if p_base is not null then
    select * into previous from public.research_briefs where id=p_base and brand_id=p_brand;
    if not found then raise exception 'Research version is unavailable' using errcode='P0002'; end if;
    series_key := coalesce(previous.series_id,previous.id);
  else
    series_key := p_request;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_brand::text || ':' || series_key::text,0));

  select * into repeated from public.research_briefs where id=p_request and brand_id=p_brand;
  if found then
    if repeated.series_id=series_key and repeated.topic=trim(p_topic)
      and repeated.language=p_language and repeated.project_id is not distinct from p_project
      and repeated.recommendations=p_notes
      and coalesce((select jsonb_agg(jsonb_build_object('url',url,'title',title,'snippet',coalesce(evidence->>'excerpt',''),
        'retrievedAt',coalesce(evidence->>'reportedRetrievedAt','')) order by position)
        from public.research_sources where brand_id=p_brand and brief_id=p_request),'[]')=p_sources
      and (select content from public.seo_packages where brand_id=p_brand and research_brief_id=p_request)
        is not distinct from (case when p_seo is not null then p_seo || jsonb_build_object('language',p_language) end)
    then return repeated.id; end if;
    raise exception 'Save identifier is already in use' using errcode='23505';
  end if;
  if p_base is not null and exists (select 1 from public.research_briefs
    where brand_id=p_brand and series_id=series_key and version_no>previous.version_no)
  then raise exception 'A newer version exists' using errcode='40001'; end if;

  insert into public.research_briefs(id,brand_id,project_id,series_id,version_no,topic,language,recommendations)
    values(p_request,p_brand,p_project,series_key,coalesce(previous.version_no,0)+1,trim(p_topic),p_language,p_notes);
  for item in select value from jsonb_array_elements(p_sources) loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'Invalid citation' using errcode='22023'; end if;
    if exists (select 1 from jsonb_each(item)
      where key not in ('url','title','snippet','retrievedAt') or jsonb_typeof(value)<>'string')
      or coalesce(item->>'url','') !~ '^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'
      or strpos(item->>'url',chr(92))>0 or length(item->>'url')>2000
      or coalesce(length(trim(item->>'title')),0) not between 1 and 240
      or length(coalesce(item->>'snippet',''))>2000
    then raise exception 'Invalid citation URL or text' using errcode='22023'; end if;
    observation := null;
    if coalesce(item->>'retrievedAt','')<>'' then
      if item->>'retrievedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$'
      then raise exception 'Invalid citation timestamp' using errcode='22023'; end if;
      observation := (item->>'retrievedAt')::timestamptz;
      if observation > now()+interval '5 minutes' then raise exception 'Invalid citation timestamp' using errcode='22023'; end if;
    end if;
    insert into public.research_sources(brand_id,brief_id,url,title,retrieved_at,evidence,position)
      values(p_brand,p_request,item->>'url',item->>'title',observation,
        jsonb_build_object('excerpt',coalesce(item->>'snippet',''),'reportedRetrievedAt',coalesce(item->>'retrievedAt','')),
        saved_ordinal);
    saved_ordinal := saved_ordinal + 1;
  end loop;

  if p_seo is not null then
    select coalesce(max(version_no),0)+1 into seo_version
      from public.seo_packages where brand_id=p_brand and project_id=p_project;
    insert into public.seo_packages(brand_id,project_id,version_no,content,research_brief_id)
      values(p_brand,p_project,seo_version,p_seo || jsonb_build_object('language',p_language),p_request);
  end if;
  return p_request;
end;
$$;

revoke all on function public.cfa_save_research_as(uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function public.cfa_save_research(
  p_brand uuid,p_project uuid,p_base uuid,p_request uuid,p_topic text,p_language text,
  p_notes jsonb,p_sources jsonb,p_seo jsonb default null
) returns uuid language sql security definer set search_path='' as $$
 select public.cfa_save_research_as(auth.uid(),p_brand,p_project,p_base,p_request,p_topic,p_language,p_notes,p_sources,p_seo);
$$;

create function public.cfa_agent_build_as(p_actor uuid,p_brand uuid,p_project uuid,p_id uuid,p_template text,p_objective text,p_budget numeric)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=p_actor; workflow public.workflow_runs%rowtype;
  steps jsonb:=public.cfa_agent_templates()->p_template; step jsonb; i integer:=0; dependency integer;
  cfg public.agent_configurations%rowtype; snapshot jsonb; plan_data jsonb; task_ids uuid[]:='{}'; task_id uuid;
  project_name text; research jsonb; seo jsonb; approvals jsonb; analytics jsonb;
begin
  if (case when p_actor=auth.uid() then public.cfa_creative_writer(p_brand,false) is null else not public.cfa_factory_can_edit(p_brand,p_actor) end) then raise exception 'Active brand writer required' using errcode='42501'; end if;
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

revoke all on function public.cfa_agent_build_as(uuid,uuid,uuid,uuid,text,text,numeric) from public,anon,authenticated,service_role;

create or replace function public.cfa_agent_build(p_brand uuid,p_project uuid,p_id uuid,p_template text,p_objective text,p_budget numeric)
returns uuid language sql security definer set search_path='' as $$
 select public.cfa_agent_build_as(auth.uid(),p_brand,p_project,p_id,p_template,p_objective,p_budget);
$$;

create function public.cfa_save_timeline_as(p_actor uuid,p_brand_id uuid,p_project_id uuid,p_base_id uuid,p_language text,p_master_id uuid,p_tracks jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := p_actor;
  latest public.timeline_versions%rowtype;
  clip jsonb;
  clip_kind text;
  target_version uuid;
  timeline_key uuid;
begin
  if actor is null or not exists (
    select 1 from public.brand_members member
    join public.workspace_members workspace_member using (workspace_id, user_id)
    join public.brands brand on brand.id = member.brand_id and brand.workspace_id = member.workspace_id
    where member.brand_id = p_brand_id and member.user_id = actor and brand.archived_at is null
      and member.role in ('manager', 'creator')
    for share of member, workspace_member, brand
  ) then raise exception 'Timeline write access is required' using errcode = '42501'; end if;

  if p_language is null or p_language !~ '^[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$'
     or jsonb_typeof(p_tracks) is distinct from 'array' or length(p_tracks::text) > 180000 then
    raise exception 'Invalid timeline language or tracks' using errcode = '22023';
  end if;
  if jsonb_array_length(p_tracks) > 250 then
    raise exception 'Timeline has too many clips' using errcode = '22023';
  end if;

  perform 1 from public.projects
    where id = p_project_id and brand_id = p_brand_id and archived_at is null for update;
  if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;

  if p_master_id is not null and not exists (
    select 1 from public.asset_versions version
    join public.media_assets asset on asset.brand_id = version.brand_id and asset.id = version.asset_id
    where version.brand_id = p_brand_id and version.id = p_master_id and version.verified_at is not null
      and asset.archived_at is null and version.mime_type = 'video/mp4'
  ) then raise exception 'Raw visual master is unavailable' using errcode = '22023'; end if;

  for clip in select value from jsonb_array_elements(p_tracks) loop
    if jsonb_typeof(clip) is distinct from 'object' then
      raise exception 'Invalid timeline clip' using errcode = '22023';
    end if;
    clip_kind := clip->>'track';
    if clip_kind is null or clip_kind not in
        ('video','voiceover','dialogue','music','effects','ambience','subtitles','text','branding')
      or coalesce(clip->>'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(clip->>'startMs', '') !~ '^[0-9]{1,8}$'
      or coalesce(clip->>'sourceMs', '') !~ '^[0-9]{1,8}$'
      or coalesce(clip->>'durationMs', '') !~ '^[0-9]{1,8}$'
      or coalesce(clip->>'volume', '') !~ '^[0-9]{1,3}$'
      or coalesce(clip->>'transition', '') not in ('cut','fade')
      or exists (select 1 from jsonb_object_keys(clip) as field
        where field not in ('id','track','assetVersionId','text','startMs','sourceMs','durationMs','volume','transition'))
    then raise exception 'Invalid timeline clip fields' using errcode = '22023'; end if;
    if (clip->>'durationMs')::integer < 100 or (clip->>'volume')::integer > 100 then
      raise exception 'Invalid clip duration or volume' using errcode = '22023';
    end if;

    if clip_kind in ('subtitles','text','branding') then
      if clip->>'assetVersionId' is not null or jsonb_typeof(clip->'text') is distinct from 'string' or
         length(trim(clip->>'text')) not between 1 and 1000 then
        raise exception 'Overlay clips require text' using errcode = '22023';
      end if;
    else
      if coalesce(clip->>'assetVersionId', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        or clip->>'text' is not null then raise exception 'Invalid clip asset' using errcode = '22023'; end if;
      target_version := (clip->>'assetVersionId')::uuid;
      if not exists (
        select 1 from public.asset_versions version
        join public.media_assets asset on asset.brand_id = version.brand_id and asset.id = version.asset_id
        where version.brand_id = p_brand_id and version.id = target_version
          and version.verified_at is not null and asset.archived_at is null
          and (case when clip_kind = 'video' then split_part(version.mime_type, '/', 1) in ('video','image')
                    else split_part(version.mime_type, '/', 1) = 'audio' end)
      ) then raise exception 'Clip asset is unavailable' using errcode = '22023'; end if;
    end if;
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(p_tracks)) <> jsonb_array_length(p_tracks) then
    raise exception 'Timeline contains a duplicate clip' using errcode = '22023';
  end if;

  -- Each track is a sequence of non-overlapping intervals. Different tracks may overlap.
  if exists (
    select 1 from (
      select value->>'track' as track, (value->>'startMs')::integer as starts,
        lag((value->>'startMs')::integer + (value->>'durationMs')::integer) over (
          partition by value->>'track' order by (value->>'startMs')::integer, value->>'id'
        ) as previous_end
      from jsonb_array_elements(p_tracks)
    ) as intervals where starts < previous_end
  ) then raise exception 'Clips on the same track overlap' using errcode = '22023'; end if;

  select * into latest from public.timeline_versions
    where project_id = p_project_id and brand_id = p_brand_id order by version_no desc limit 1;
  if latest.id is not null and latest.tracks = p_tracks and latest.language = p_language
    and latest.raw_master_version_id is not distinct from p_master_id then return latest.id; end if;
  if latest.id is distinct from p_base_id then
    raise exception 'A newer timeline version exists' using errcode = '40001';
  end if;

  insert into public.timeline_versions(brand_id, project_id, version_no, language, raw_master_version_id, tracks)
    values (p_brand_id, p_project_id, coalesce(latest.version_no, 0) + 1, p_language, p_master_id, p_tracks)
    returning id into timeline_key;
  return timeline_key;
end;
$$;

revoke all on function public.cfa_save_timeline_as(uuid,uuid,uuid,uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.cfa_save_timeline(
  p_brand_id uuid, p_project_id uuid, p_base_id uuid, p_language text, p_master_id uuid, p_tracks jsonb
) returns uuid language sql security definer set search_path='' as $$
 select public.cfa_save_timeline_as(auth.uid(),p_brand_id,p_project_id,p_base_id,p_language,p_master_id,p_tracks);
$$;

create function public.cfa_request_profile_render_as(p_actor uuid,p_brand uuid,p_project uuid,p_timeline uuid,p_profile text,p_fps integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := p_actor;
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

revoke all on function public.cfa_request_profile_render_as(uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated,service_role;

create or replace function public.cfa_request_profile_render(p_brand uuid,p_project uuid,p_timeline uuid,p_profile text,p_fps integer)
returns uuid language sql security definer set search_path='' as $$
 select public.cfa_request_profile_render_as(auth.uid(),p_brand,p_project,p_timeline,p_profile,p_fps);
$$;

create function public.cfa_factory_queue_production_as(p_actor uuid,p_brand uuid,p_plan uuid,p_hash text,p_retry boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved public.factory_production_plans%rowtype; prior public.factory_production_attempts%rowtype;
 doc jsonb; base uuid; timeline uuid; output uuid; status text; actual_sources jsonb; reviewer uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,p_actor) then raise exception 'Production write access required' using errcode='42501'; end if;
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
   timeline:=public.cfa_save_timeline_as(p_actor,p_brand,saved.project_id,base,doc->>'language',(doc->>'master')::uuid,doc->'timeline');
 end if;
 if doc->>'mode'='scenes' then
   insert into public.factory_scene_timelines values(p_brand,timeline,p_plan) on conflict do nothing;
   if not exists(select 1 from public.factory_scene_timelines where brand_id=p_brand and timeline_id=timeline and plan_id=p_plan)
   then raise exception 'Timeline belongs to a different production plan' using errcode='40001'; end if;
 end if;
 output:=public.cfa_request_profile_render_as(p_actor,p_brand,saved.project_id,timeline,doc->>'profile',(doc->>'fps')::integer);
 insert into public.factory_production_attempts(brand_id,plan_id,attempt,timeline_id,export_id)
 values(p_brand,p_plan,coalesce(prior.attempt,0)+1,timeline,output);
 return output;
end;
$$;

revoke all on function public.cfa_factory_queue_production_as(uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;

create or replace function public.cfa_factory_queue_production(p_brand uuid,p_plan uuid,p_hash text,p_retry boolean)
returns uuid language sql security definer set search_path='' as $$
 select public.cfa_factory_queue_production_as(auth.uid(),p_brand,p_plan,p_hash,p_retry);
$$;

create function public.cfa_factory_episode_as(p_actor uuid,p_brand uuid,p_topic uuid,p_date date,p_series_revision integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare topic public.factory_topics%rowtype; version public.factory_series_versions%rowtype; source public.factory_vault_versions%rowtype; item uuid; project uuid; research uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,p_actor) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 select * into topic from public.factory_topics where brand_id=p_brand and id=p_topic and state='approved' for update;
 if not found then raise exception 'An approved topic is required' using errcode='42501'; end if;
 select id into item from public.factory_episodes where brand_id=p_brand and topic_id=p_topic;
 if found then return item; end if;
 select v.* into version from public.factory_series s join public.factory_series_versions v
   on (v.brand_id,v.series_id,v.revision)=(s.brand_id,s.id,coalesce(p_series_revision,s.revision))
   where s.brand_id=p_brand and s.id=topic.series_id and s.archived_at is null for share of s;
 if not found then raise exception 'Series unavailable' using errcode='42501'; end if;
 project:=public.cfa_write_project_as(p_actor,p_brand,'create',null,left(topic.title,120),case topic.format when 'short' then 'short_video' else 'long_video' end,
    jsonb_build_object('description',left(topic.rationale,3000),'language',version.language));
 if topic.vault_id is not null then
   select * into source from public.factory_vault_versions where brand_id=p_brand and vault_id=topic.vault_id and revision=topic.vault_revision;
   research:=public.cfa_save_research_as(p_actor,p_brand,project,null,gen_random_uuid(),topic.title,
    case version.language when 'other' then 'und' else version.language end,
    jsonb_build_object('goal',topic.rationale,'opportunities','Vault source '||source.vault_id||' revision '||source.revision||' · '||source.verification),
    jsonb_build_array(jsonb_build_object('url',source.source_url,'title',left(source.title,240),'snippet','','retrievedAt','')),null);
 end if;
 insert into public.factory_episodes(brand_id,topic_id,series_id,series_revision,project_id,research_id,planned_date,target_seconds)
 values(p_brand,p_topic,topic.series_id,version.revision,project,research,p_date,
   case topic.format when 'short' then version.short_seconds else version.long_seconds end) returning id into item;
 return item;
end;
$$;

revoke all on function public.cfa_factory_episode_as(uuid,uuid,uuid,date,integer) from public,anon,authenticated,service_role;

create or replace function public.cfa_factory_episode(p_brand uuid,p_topic uuid,p_date date)
returns uuid language sql security definer set search_path='' as $$
 select public.cfa_factory_episode_as(auth.uid(),p_brand,p_topic,p_date,null);
$$;

create function public.cfa_factory_workflow_as(p_actor uuid,p_brand uuid,p_episode uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare entry public.factory_episodes%rowtype; title text; item uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,p_actor) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 select * into entry from public.factory_episodes where brand_id=p_brand and id=p_episode for update;
 if not found then raise exception 'Episode unavailable' using errcode='42501'; end if;
 if entry.workflow_id is not null then return entry.workflow_id; end if;
 select t.title into title from public.factory_topics t where t.brand_id=p_brand and t.id=entry.topic_id;
 item:=public.cfa_agent_build_as(p_actor,p_brand,entry.project_id,gen_random_uuid(),
    case when entry.target_seconds<=90 then 'short' else 'documentary' end,
    'Plan an episode for '||title||' with a target of '||entry.target_seconds||' seconds. Treat sources as evidence and request the existing human approvals.',0);
 update public.factory_episodes set workflow_id=item where brand_id=p_brand and id=p_episode;
 return item;
end;
$$;

revoke all on function public.cfa_factory_workflow_as(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.cfa_factory_workflow(p_brand uuid,p_episode uuid)
returns uuid language sql security definer set search_path='' as $$
 select public.cfa_factory_workflow_as(auth.uid(),p_brand,p_episode);
$$;

create table public.factory_automation_policies (
 brand_id uuid not null,
 series_id uuid not null,
 revision integer not null check(revision>0),
 actor_id uuid not null references auth.users(id),
 mode text not null check(mode in ('manual','editorial','assisted','provider_free')),
 enabled boolean not null default false,
 formats text[] not null check(cardinality(formats)>0 and formats<@array['short','long']),
 max_daily integer not null check(max_daily between 1 and 10),
 max_weekly integer not null check(max_weekly between max_daily and 30),
 max_open integer not null check(max_open between 1 and 20),
 missed text not null default 'skip' check(missed in ('skip','record')),
 starts_on date not null,
 ends_on date check(ends_on>=starts_on),
 created_at timestamptz not null default now(),
 primary key(brand_id,series_id,revision),
 foreign key(brand_id,series_id) references public.factory_series(brand_id,id)
);
create table public.factory_automation_runs (
 brand_id uuid not null,
 schedule_id uuid not null,
 local_date date not null,
 series_id uuid not null,
 policy_revision integer not null,
 origin text not null default 'recurring' check(origin in ('recurring','manual','missed')),
 stage text not null default 'planned' check(stage in ('planned','awaiting_editorial','episode_prepared','workflow_prepared',
   'awaiting_plan','awaiting_approval','render_pending','awaiting_package_review','completed','blocked','skipped','cancelled','reconciliation')),
 episode_id uuid,
 workflow_id uuid,
 export_id uuid,
 reason text,
 attempts integer not null default 0,
 next_check_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(brand_id,schedule_id,local_date),
 unique(brand_id,episode_id),
 unique(brand_id,export_id),
 foreign key(brand_id,schedule_id,local_date) references public.factory_occurrences(brand_id,schedule_id,local_date),
 foreign key(brand_id,series_id,policy_revision) references public.factory_automation_policies(brand_id,series_id,revision),
 foreign key(brand_id,episode_id) references public.factory_episodes(brand_id,id),
 foreign key(brand_id,workflow_id) references public.workflow_runs(brand_id,id),
 foreign key(brand_id,export_id) references public.exports(brand_id,id)
);
create table public.factory_automation_exports (
 brand_id uuid not null,
 export_id uuid not null,
 schedule_id uuid not null,
 local_date date not null,
 primary key(brand_id,export_id),
 foreign key(brand_id,export_id) references public.exports(brand_id,id),
 foreign key(brand_id,schedule_id,local_date) references public.factory_automation_runs(brand_id,schedule_id,local_date)
);
alter table public.factory_automation_exports enable row level security;
revoke all on public.factory_automation_exports from public,anon,authenticated,service_role;
create index factory_automation_due on public.factory_automation_runs(next_check_at) where stage not in ('cancelled','completed','skipped');

do $$
declare target text;
begin
 foreach target in array array['factory_automation_policies','factory_automation_runs'] loop
   execute format('alter table public.%I enable row level security',target);
   execute format('revoke all on public.%I from public,anon,authenticated,service_role',target);
   execute format('grant select on public.%I to authenticated',target);
   execute format('create policy factory_automation_read on public.%I for select to authenticated using ((select public.cfa_release_current_user_allowed()) and public.cfa_can_read_brand(brand_id))',target);
 end loop;
end;
$$;

create function public.cfa_factory_manager(p_brand uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.cfa_factory_can_edit(p_brand,p_actor) and exists(select 1 from public.brand_members
   where brand_id=p_brand and user_id=p_actor and role='manager');
$$;

create function public.cfa_factory_save_automation(p_brand uuid,p_series uuid,p_expected integer,p_mode text,p_enabled boolean,
 p_formats text[],p_daily integer,p_weekly integer,p_open integer,p_missed text,p_start date,p_end date)
returns integer language plpgsql security definer set search_path='' as $$
declare current_revision integer;
begin
 if not public.cfa_factory_manager(p_brand,auth.uid()) then raise exception 'Series manager required' using errcode='42501'; end if;
 perform 1 from public.factory_series where brand_id=p_brand and id=p_series and archived_at is null for update;
 if not found then raise exception 'Active series required' using errcode='42501'; end if;
 select coalesce(max(revision),0) into current_revision from public.factory_automation_policies where brand_id=p_brand and series_id=p_series;
 if current_revision is distinct from p_expected then raise exception 'Automation policy changed' using errcode='40001'; end if;
 if p_enabled and not exists(select 1 from public.brands b join public.factory_schedule_policy p on p.workspace_id=b.workspace_id
   join public.release_controls c on c.environment='staging' where b.id=p_brand and p.enabled)
 then raise exception 'Staging workspace authorization required' using errcode='42501'; end if;
 insert into public.factory_automation_policies(brand_id,series_id,revision,actor_id,mode,enabled,formats,max_daily,max_weekly,max_open,missed,starts_on,ends_on)
 values(p_brand,p_series,current_revision+1,auth.uid(),p_mode,p_enabled,p_formats,p_daily,p_weekly,p_open,p_missed,p_start,p_end);
 return current_revision+1;
end;
$$;

create function public.cfa_factory_pin_automation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.factory_automation_runs(brand_id,schedule_id,local_date,series_id,policy_revision)
 select new.brand_id,new.schedule_id,new.local_date,new.series_id,p.revision
 from public.factory_automation_policies p join public.factory_schedules s on (s.brand_id,s.series_id)=(p.brand_id,p.series_id)
 where p.brand_id=new.brand_id and p.series_id=new.series_id and s.id=new.schedule_id
   and p.revision=(select max(revision) from public.factory_automation_policies where brand_id=p.brand_id and series_id=p.series_id)
   and p.enabled and p.mode<>'manual' and s.format=any(p.formats)
   and new.local_date between p.starts_on and coalesce(p.ends_on,'infinity'::date)
 on conflict do nothing;
 return new;
end;
$$;
create trigger factory_pin_automation after insert on public.factory_occurrences
for each row execute function public.cfa_factory_pin_automation();

create function public.cfa_factory_automation_allowed(p_brand uuid,p_schedule uuid,p_day date)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.factory_automation_runs r
  join public.factory_automation_policies p on (p.brand_id,p.series_id,p.revision)=(r.brand_id,r.series_id,r.policy_revision)
  join public.factory_schedules s on (s.brand_id,s.id)=(r.brand_id,r.schedule_id)
  join public.factory_series fs on (fs.brand_id,fs.id)=(p.brand_id,p.series_id)
  join public.brands b on b.id=r.brand_id
  join public.factory_schedule_policy w on w.workspace_id=b.workspace_id and w.enabled
  join public.release_controls c on c.environment='staging'
  where r.brand_id=p_brand and r.schedule_id=p_schedule and r.local_date=p_day
   and r.stage not in ('cancelled','skipped') and fs.archived_at is null and s.enabled
   and p.enabled and p.mode<>'manual' and s.format=any(p.formats)
   and p.revision=(select max(revision) from public.factory_automation_policies where brand_id=p.brand_id and series_id=p.series_id)
   and (now() at time zone s.zone)::date between p.starts_on and coalesce(p.ends_on,'infinity'::date)
   and public.cfa_factory_manager(r.brand_id,p.actor_id) and public.cfa_factory_manager(r.brand_id,s.actor_id));
$$;

create function public.cfa_factory_propose_for_occurrence(p_brand uuid,p_schedule uuid,p_date date,p_actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare occurrence public.factory_occurrences%rowtype; schedule public.factory_schedules%rowtype;
 source public.factory_vault_versions%rowtype; proposal uuid;
begin
 select * into occurrence from public.factory_occurrences
 where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,p_date) for update;
 if not found then return null; end if;
 if occurrence.topic_id is not null then return occurrence.topic_id; end if;
 select * into strict schedule from public.factory_schedules where (brand_id,id)=(p_brand,p_schedule);
 if schedule.vault_collection is null then return null; end if;
 perform 1 from public.factory_series where brand_id=p_brand and id=schedule.series_id for update;
 select v.* into source from public.factory_vault h join public.factory_vault_versions v
   on (v.brand_id,v.vault_id,v.revision)=(h.brand_id,h.id,h.revision)
 where h.brand_id=p_brand and h.archived_at is null and v.verification='editor_verified'
   and v.evidence->>'collection'=schedule.vault_collection
   and not exists(select 1 from public.factory_topics t left join public.factory_vault_versions prior
    on (prior.brand_id,prior.vault_id,prior.revision)=(t.brand_id,t.vault_id,t.vault_revision)
    where t.brand_id=p_brand and t.series_id=schedule.series_id
      and (t.vault_id=h.id or prior.source_url=v.source_url
        or t.title_key=trim(regexp_replace(lower(left(v.title,180)),'[[:space:]]+',' ','g'))))
 order by v.created_at,v.vault_id limit 1;
 if not found then return null; end if;
 insert into public.factory_topics(brand_id,series_id,title,format,rationale,vault_id,vault_revision,created_by)
 values(p_brand,occurrence.series_id,left(source.title,180),schedule.format,
   'Proposed from the configured editorial collection. Review the pinned evidence before approval.',
   source.vault_id,source.revision,p_actor) returning id into proposal;
 update public.factory_occurrences set topic_id=proposal where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,p_date);
 return proposal;
end;
$$;

create function public.cfa_factory_run_today(p_brand uuid,p_schedule uuid)
returns date language plpgsql security definer set search_path='' as $$
declare schedule public.factory_schedules%rowtype; today date; revision integer;
begin
 if not public.cfa_factory_manager(p_brand,auth.uid()) then raise exception 'Schedule manager required' using errcode='42501'; end if;
 select * into schedule from public.factory_schedules where brand_id=p_brand and id=p_schedule and enabled for update;
 if not found or not exists(select 1 from public.brands b join public.factory_schedule_policy p on p.workspace_id=b.workspace_id
  join public.release_controls c on c.environment='staging' where b.id=p_brand and p.enabled)
 then raise exception 'Staging schedule unavailable' using errcode='42501'; end if;
 today:=(now() at time zone schedule.zone)::date;
 if today not between schedule.starts_on and coalesce(schedule.ends_on,'infinity'::date)
 then raise exception 'Schedule is outside its active dates' using errcode='22023'; end if;
 select s.revision into revision from public.factory_series s where s.brand_id=p_brand and s.id=schedule.series_id and s.archived_at is null;
 if revision is null then raise exception 'Active series required' using errcode='42501'; end if;
 insert into public.factory_occurrences(brand_id,series_id,schedule_id,series_revision,local_date,scheduled_at)
 values(p_brand,schedule.series_id,p_schedule,revision,today,now()) on conflict do nothing;
 if found then
   update public.factory_automation_runs set origin='manual' where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,today);
   perform public.cfa_factory_propose_for_occurrence(p_brand,p_schedule,today,auth.uid());
 end if;
 return today;
end;
$$;

create function public.cfa_factory_cancel_occurrence(p_brand uuid,p_schedule uuid,p_day date)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.cfa_factory_manager(p_brand,auth.uid()) then raise exception 'Schedule manager required' using errcode='42501'; end if;
 update public.factory_automation_runs set stage='cancelled',reason='cancelled_by_manager',updated_at=now()
 where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,p_day) and stage not in ('completed','cancelled','skipped');
end;
$$;

revoke all on function public.cfa_factory_manager(uuid,uuid),public.cfa_factory_pin_automation(),
 public.cfa_factory_automation_allowed(uuid,uuid,date),public.cfa_factory_propose_for_occurrence(uuid,uuid,date,uuid),
 public.cfa_factory_save_automation(uuid,uuid,integer,text,boolean,text[],integer,integer,integer,text,date,date),
 public.cfa_factory_run_today(uuid,uuid),public.cfa_factory_cancel_occurrence(uuid,uuid,date)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_save_automation(uuid,uuid,integer,text,boolean,text[],integer,integer,integer,text,date,date),
 public.cfa_factory_run_today(uuid,uuid),public.cfa_factory_cancel_occurrence(uuid,uuid,date) to authenticated;

create function public.cfa_factory_coordinate(p_brand uuid,p_schedule uuid,p_day date)
returns void language plpgsql security definer set search_path='' as $$
declare run public.factory_automation_runs%rowtype; policy public.factory_automation_policies%rowtype;
 occurrence public.factory_occurrences%rowtype; topic_state text; plan public.factory_production_plans%rowtype;
 export_state text; render_state text; outcome text; note text; current_export uuid; approved boolean;
begin
 select * into strict run from public.factory_automation_runs
 where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,p_day) for update;
 select * into strict policy from public.factory_automation_policies
 where (brand_id,series_id,revision)=(p_brand,run.series_id,run.policy_revision);
 select * into strict occurrence from public.factory_occurrences
 where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,p_day);
 if not public.cfa_factory_automation_allowed(p_brand,p_schedule,p_day) then
   outcome:='blocked';note:='policy_or_actor_unavailable';
 else
   if occurrence.topic_id is null then
     occurrence.topic_id:=public.cfa_factory_propose_for_occurrence(p_brand,p_schedule,p_day,policy.actor_id);
   end if;
   select state into topic_state from public.factory_topics where brand_id=p_brand and id=occurrence.topic_id;
   if topic_state is null then outcome:='blocked';note:='no_eligible_topic';
   elsif topic_state='rejected' then outcome:='skipped';note:='topic_rejected';
   elsif topic_state<>'approved' then outcome:='awaiting_editorial';
   elsif policy.mode='editorial' then outcome:='awaiting_editorial';note:='editorial_only';
   else
     perform 1 from public.factory_series where brand_id=p_brand and id=run.series_id for update;
     if run.episode_id is null then
       if (select count(*) from public.factory_automation_runs x where x.brand_id=p_brand and x.series_id=run.series_id
         and x.episode_id is not null and x.local_date=p_day)>=policy.max_daily
        or (select count(*) from public.factory_automation_runs x where x.brand_id=p_brand and x.series_id=run.series_id
         and x.episode_id is not null and date_trunc('week',x.local_date::timestamp)=date_trunc('week',p_day::timestamp))>=policy.max_weekly
        or (select count(*) from public.factory_automation_runs x where x.brand_id=p_brand and x.series_id=run.series_id
         and x.episode_id is not null and x.stage not in ('completed','cancelled','skipped'))>=policy.max_open
       then outcome:='blocked';note:='series_capacity';
       else
         run.episode_id:=public.cfa_factory_episode_as(policy.actor_id,p_brand,occurrence.topic_id,p_day,occurrence.series_revision);
         if not exists(select 1 from public.factory_episodes ep where ep.brand_id=p_brand and ep.id=run.episode_id
             and ep.series_revision=occurrence.series_revision)
         then raise exception 'Existing episode pins a different series revision' using errcode='40001'; end if;
       end if;
     end if;
     if run.episode_id is not null then
       run.workflow_id:=public.cfa_factory_workflow_as(policy.actor_id,p_brand,run.episode_id);
       if not exists(select 1 from public.factory_episodes ep where ep.brand_id=p_brand and ep.id=run.episode_id and ep.target_seconds<=90) then
         outcome:='workflow_prepared';note:='long_form_planning_only';
       elsif policy.mode='assisted' then outcome:='workflow_prepared';note:='manual_dispatch';
       else
         select * into plan from public.factory_production_plans where brand_id=p_brand and episode_id=run.episode_id
           order by revision desc limit 1;
         if plan.id is null then outcome:='awaiting_plan';
         elsif (select r.decision from public.factory_production_reviews r where r.brand_id=p_brand and r.plan_id=plan.id
           order by r.revision desc limit 1) is distinct from 'approved' then outcome:='awaiting_approval';
         else
           select a.export_id,e.status,x.stage into current_export,export_state,render_state from public.factory_production_attempts a
            join public.exports e on (e.brand_id,e.id)=(a.brand_id,a.export_id)
            join public.render_execution x on x.export_id=e.id where a.brand_id=p_brand and a.plan_id=plan.id
            order by a.attempt desc limit 1;
           if current_export is null then
             current_export:=public.cfa_factory_queue_production_as(policy.actor_id,p_brand,plan.id,plan.plan_hash,false);
             insert into public.factory_automation_exports values(p_brand,current_export,p_schedule,p_day) on conflict do nothing;
             run.export_id:=current_export;
             outcome:='render_pending';
           elsif export_state='failed' or render_state='reconciliation' then
             outcome:='reconciliation';note:='render_requires_operator';
           elsif export_state='verified' then
             run.export_id:=current_export;
             select exists(select 1 from public.review_requests r join public.review_decisions d
               on (r.brand_id,r.id,r.export_id)=(d.brand_id,d.request_id,d.export_id)
               join public.exports e on (e.brand_id,e.id)=(r.brand_id,r.export_id)
               join public.asset_versions v on (v.brand_id,v.id)=(e.brand_id,e.output_version_id)
               where r.brand_id=p_brand and r.export_id=current_export and r.output_version_id=v.id
               and r.file_checksum=v.checksum and d.file_checksum=v.checksum and d.decision='approved'
               and e.settings=r.reviewed_metadata->'exportSettings'
               and not exists(select 1 from public.review_decisions n where n.request_id=r.id and n.decision='revoked')
               and not exists(select 1 from public.review_requests n where n.brand_id=r.brand_id and n.predecessor_id=r.id))
             into approved;
             if approved and plan.plan->>'mode'='scenes' then
               approved:=exists(select 1 from public.seo_packages seo where seo.brand_id=p_brand and seo.project_id=plan.project_id
                 and seo.id=(plan.plan->>'seo')::uuid and nullif(trim(seo.content->>'description'),'') is not null)
                and exists(select 1 from public.factory_render_artifacts a join public.asset_versions v
                  on (v.brand_id,v.id)=(a.brand_id,a.version_id) join public.media_assets ma on (ma.brand_id,ma.id)=(v.brand_id,v.asset_id)
                  join public.review_requests r on r.brand_id=a.brand_id and r.output_version_id=v.id
                  join public.review_decisions d on (d.brand_id,d.request_id)=(r.brand_id,r.id)
                  where a.brand_id=p_brand and a.export_id=current_export and a.kind='thumbnail'
                   and ma.archived_at is null and v.verified_at is not null and d.decision='approved'
                   and r.file_checksum=v.checksum and d.file_checksum=v.checksum
                   and not exists(select 1 from public.review_decisions n where n.request_id=r.id and n.decision='revoked')
                   and not exists(select 1 from public.review_requests n where n.brand_id=r.brand_id and n.predecessor_id=r.id));
             end if;
             outcome:=case when approved then 'completed' else 'awaiting_package_review' end;
             note:=case when approved then 'verified_final_export_reviewed' else 'required_package_reviews_or_metadata' end;
           else outcome:='render_pending';end if;
         end if;
       end if;
     end if;
   end if;
 end if;
 update public.factory_automation_runs set episode_id=run.episode_id,workflow_id=run.workflow_id,
   export_id=run.export_id,stage=outcome,reason=note,next_check_at=now()+interval '1 minute',updated_at=now(),attempts=0
 where (brand_id,schedule_id,local_date)=(p_brand,p_schedule,p_day);
end;
$$;

create function public.cfa_factory_coordinate_due()
returns integer language plpgsql security definer set search_path='' as $$
declare row public.factory_automation_runs%rowtype; processed integer:=0;
begin
 if not exists(select 1 from public.release_controls where environment='staging') then return 0; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('cfa.factory.coordinate',0)) then return 0; end if;
 for row in select * from public.factory_automation_runs where stage not in ('completed','skipped','cancelled')
   and next_check_at<=now() order by next_check_at,brand_id,schedule_id,local_date limit 12 for update skip locked
 loop
   begin
     perform public.cfa_factory_coordinate(row.brand_id,row.schedule_id,row.local_date);
   exception when check_violation or insufficient_privilege or invalid_parameter_value or serialization_failure or unique_violation then
     update public.factory_automation_runs set attempts=attempts+1,stage='blocked',
      reason=case sqlstate when '23514' then 'limit_or_quota' when '42501' then 'authorization_required'
        when '40001' then 'revision_conflict' when '23505' then 'existing_association' else 'configuration_or_material_required' end,
      next_check_at=now()+least(attempts+1,15)*interval '1 minute',updated_at=now()
     where (brand_id,schedule_id,local_date)=(row.brand_id,row.schedule_id,row.local_date);
   end;
   processed:=processed+1;
 end loop;
 return processed;
end;
$$;

revoke all on function public.cfa_factory_coordinate(uuid,uuid,date),public.cfa_factory_coordinate_due()
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_coordinate_due() to service_role;

create or replace function public.cfa_factory_record_due()
returns integer language plpgsql security definer set search_path='' as $$
declare inserted integer:=0; occurrence public.factory_occurrences%rowtype;
 scheduled public.factory_schedules%rowtype;
begin
 -- No hosted dispatch. Only a manually authorized staging operator can enable
 -- individual schedules by SQL. A due run writes a planning occurrence only.
 if not exists(select 1 from public.release_controls where environment='staging') then return 0; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('cfa.factory.schedule.scan',0)) then return 0; end if;
 for occurrence in
 with candidates as (
  select sc.brand_id,sc.series_id,sc.id,s.revision,(now() at time zone sc.zone)::date as local_date,
    (((now() at time zone sc.zone)::date + sc.local_time) at time zone sc.zone) as due
  from public.factory_schedules sc join public.factory_series s on (s.brand_id,s.id)=(sc.brand_id,sc.series_id)
  join public.brands b on b.id=sc.brand_id
  join public.factory_schedule_policy p on p.workspace_id=b.workspace_id and p.enabled
  where sc.enabled and s.archived_at is null
   and (now() at time zone sc.zone)::date between sc.starts_on and coalesce(sc.ends_on,'infinity'::date)
   and extract(isodow from now() at time zone sc.zone)=any(sc.weekdays)
   and public.cfa_factory_can_edit(sc.brand_id,sc.actor_id)
   and exists(select 1 from public.brand_members m where m.brand_id=sc.brand_id and m.user_id=sc.actor_id and m.role='manager')
   and not exists(select 1 from public.factory_occurrences x where x.brand_id=sc.brand_id and x.schedule_id=sc.id
    and x.local_date=(now() at time zone sc.zone)::date)
   and (((now() at time zone sc.zone)::date + sc.local_time) at time zone sc.zone)<=now()
   and ((((now() at time zone sc.zone)::date + sc.local_time) at time zone sc.zone)>=now()-interval '15 minutes'
      or exists(select 1 from public.factory_automation_policies ap where ap.brand_id=sc.brand_id and ap.series_id=sc.series_id
        and ap.enabled and ap.mode<>'manual' and ap.missed='record' and sc.format=any(ap.formats)
        and (now() at time zone sc.zone)::date between ap.starts_on and coalesce(ap.ends_on,'infinity'::date)
        and ap.revision=(select max(revision) from public.factory_automation_policies where brand_id=sc.brand_id and series_id=sc.series_id)))
  order by sc.brand_id,sc.id limit 100 for update of sc skip locked
 )
 insert into public.factory_occurrences(brand_id,series_id,schedule_id,series_revision,local_date,scheduled_at)
 select brand_id,series_id,id,revision,local_date,due from candidates on conflict do nothing returning *
 loop
   inserted:=inserted+1;
   select * into scheduled from public.factory_schedules where brand_id=occurrence.brand_id and id=occurrence.schedule_id;
   if occurrence.scheduled_at < now()-interval '15 minutes' then
     update public.factory_automation_runs set stage='skipped',origin='missed',reason='outside_lookback'
     where (brand_id,schedule_id,local_date)=(occurrence.brand_id,occurrence.schedule_id,occurrence.local_date);
   else
     perform public.cfa_factory_propose_for_occurrence(occurrence.brand_id,occurrence.schedule_id,occurrence.local_date,scheduled.actor_id);
   end if;
 end loop;
 return inserted;
end;
$$;

create or replace function public.cfa_factory_render_allowed(p_export uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
   select exists(select 1 from public.brands b join public.factory_production_policy p on b.workspace_id=p.workspace_id
     join public.release_controls r on r.environment='staging' where b.id=f.brand_id and b.archived_at is null and p.enabled)
   and not exists(select 1 from public.factory_automation_exports ar where ar.brand_id=f.brand_id and ar.export_id=p_export
     and not public.cfa_factory_automation_allowed(ar.brand_id,ar.schedule_id,ar.local_date))
   and public.cfa_factory_can_edit(f.brand_id,(rp.plan->>'requestedBy')::uuid)
   and not exists(select 1 from public.factory_production_plans newer where newer.brand_id=f.brand_id
     and newer.episode_id=f.episode_id and newer.revision>f.revision)
   and exists(select 1 from public.projects p where p.brand_id=f.brand_id and p.id=f.project_id and p.archived_at is null)
   and (select id from public.blueprint_versions where brand_id=f.brand_id and project_id=f.project_id
      order by version_no desc limit 1)=(f.plan->>'storyboard')::uuid
   and exists(select 1 from public.factory_production_reviews r join public.brand_members m
      on m.brand_id=r.brand_id and m.user_id=r.reviewer join public.workspace_members w using(workspace_id,user_id)
      join auth.users u on u.id=r.reviewer
      where (r.brand_id,r.plan_id)=(f.brand_id,f.id) and r.decision='approved'
      and r.revision=(select max(z.revision) from public.factory_production_reviews z where (z.brand_id,z.plan_id)=(f.brand_id,f.id))
      and m.role in ('manager','reviewer') and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
      and public.cfa_release_user_allowed(r.reviewer))
   from public.factory_production_attempts a join public.factory_production_plans f on (f.brand_id,f.id)=(a.brand_id,a.plan_id)
   join public.render_plans rp on rp.export_id=a.export_id where a.export_id=p_export
 ), not exists(select 1 from public.factory_production_attempts where export_id=p_export));
$$;

create table public.factory_analytics_topics (
 brand_id uuid not null,
 topic_id uuid not null,
 series_id uuid not null,
 publication_id uuid not null,
 period_end date not null,
 evidence_ids uuid[] not null check(cardinality(evidence_ids)=14),
 primary key(brand_id,topic_id),
 unique(brand_id,publication_id,period_end),
 foreign key(brand_id,series_id,topic_id) references public.factory_topics(brand_id,series_id,id)
);
alter table public.factory_analytics_topics enable row level security;
revoke all on public.factory_analytics_topics from public,anon,authenticated,service_role;

create function public.cfa_factory_intelligence_evidence(p_brand uuid,p_series uuid,p_end date)
returns table(publication uuid,episode uuid,export_id uuid,topic text,format text,language text,account uuid,early numeric,late numeric,ids uuid[])
language sql stable security definer set search_path='' as $$
 with eligible as (
  select distinct j.id as publication,ep.id as episode,e.id as export_id,t.title,t.format,v.language,j.social_account_id
   from public.factory_episodes ep join public.factory_topics t on (t.brand_id,t.id)=(ep.brand_id,ep.topic_id)
   join public.factory_series_versions v on (v.brand_id,v.series_id,v.revision)=(ep.brand_id,ep.series_id,ep.series_revision)
   join public.factory_production_plans f on (f.brand_id,f.episode_id)=(ep.brand_id,ep.id)
   join public.factory_production_attempts a on (a.brand_id,a.plan_id)=(f.brand_id,f.id)
   join public.exports e on (e.brand_id,e.id,e.project_id)=(a.brand_id,a.export_id,ep.project_id)
   join public.publishing_jobs j on (j.brand_id,j.export_id)=(e.brand_id,e.id)
   join public.projects proj on (proj.brand_id,proj.id)=(ep.brand_id,ep.project_id)
   where ep.brand_id=p_brand and ep.series_id=p_series and proj.archived_at is null and e.status='verified'
    and j.analytics_hidden_at is null and public.cfa_analytics_publication(j.id,j.brand_id,j.social_account_id)
    and public.cfa_analytics_authorized(j.brand_id,j.social_account_id)
    and j.platform_confirmed_at<=(p_end-13)::timestamp at time zone 'America/Los_Angeles'
 ), daily as (
   select distinct on (m.publishing_job_id,day) m.publishing_job_id,m.id,m.value,
     (m.period_start at time zone 'America/Los_Angeles')::date as day
   from public.analytics_measurements m join eligible e on e.publication=m.publishing_job_id
   join public.analytics_sync_jobs j on (j.brand_id,j.id,j.account_id)=(m.brand_id,m.sync_job_id,e.social_account_id)
   where m.brand_id=p_brand and m.metric='views' and m.unit='count' and m.value>=0
    and m.source='youtube_analytics_daily_v1' and m.retrieved_at>now()-interval '30 days'
    and m.period_start>=(p_end-13)::timestamp at time zone 'America/Los_Angeles'
    and m.period_start<(p_end+1)::timestamp at time zone 'America/Los_Angeles'
   order by m.publishing_job_id,day,m.retrieved_at desc,m.id
 )
 select e.publication,e.episode,e.export_id,e.title,e.format,e.language,e.social_account_id,
  sum(m.value) filter(where m.day<=p_end-7),sum(m.value) filter(where m.day>p_end-7),array_agg(m.id order by m.day)
 from eligible e join daily m on m.publishing_job_id=e.publication
 group by e.publication,e.episode,e.export_id,e.title,e.format,e.language,e.social_account_id having count(*)=14
 order by e.publication limit 30;
$$;

create function public.cfa_factory_intelligence(p_brand uuid,p_series uuid,p_end date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare finish date:=coalesce(p_end,(now() at time zone 'America/Los_Angeles')::date-1);
begin
 if not public.cfa_release_current_user_allowed() or not public.cfa_can_read_brand(p_brand)
 then raise exception 'Analytics access required' using errcode='42501'; end if;
 if finish>=(now() at time zone 'America/Los_Angeles')::date or finish<(now() at time zone 'America/Los_Angeles')::date-60
 then raise exception 'Reporting date must be recent and complete' using errcode='22023'; end if;
 return jsonb_build_object('start',finish-13,'end',finish,'metric','daily_views',
 'minimumDays',14,'evidence',coalesce((select jsonb_agg(to_jsonb(row)) from public.cfa_factory_intelligence_evidence(p_brand,p_series,finish) row),'[]'));
end;
$$;

create function public.cfa_factory_propose_followup(p_brand uuid,p_series uuid,p_publication uuid,p_end date)
returns uuid language plpgsql security definer set search_path='' as $$
declare evidence record; result uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Editorial authority required' using errcode='42501'; end if;
 if p_end is null or p_end>=(now() at time zone 'America/Los_Angeles')::date or p_end<(now() at time zone 'America/Los_Angeles')::date-60
 then raise exception 'Reporting date must be recent and complete' using errcode='22023'; end if;
 perform 1 from public.factory_series where brand_id=p_brand and id=p_series and archived_at is null for update;
 if not found then raise exception 'Series unavailable' using errcode='42501'; end if;
 select * into evidence from public.cfa_factory_intelligence_evidence(p_brand,p_series,p_end) row where row.publication=p_publication;
 if not found then raise exception 'Live analytics evidence unavailable' using errcode='22023'; end if;
 select topic_id into result from public.factory_analytics_topics where brand_id=p_brand and publication_id=p_publication and period_end=p_end;
 if found then return result; end if;
 result:=public.cfa_factory_topic(p_brand,p_series,'Follow-up experiment: '||left(evidence.topic,150),evidence.format,
   'Review a follow-up experiment based on two observed seven-day windows for the same publication. Performance does not predict future outcomes.',null);
 insert into public.factory_analytics_topics values(p_brand,result,p_series,p_publication,p_end,evidence.ids);
 return result;
end;
$$;

create function public.cfa_factory_check_feedback_review()
returns trigger language plpgsql security definer set search_path='' as $$
declare evidence public.factory_analytics_topics%rowtype;
begin
 if new.state='approved' and old.state<>'approved' then
   select * into evidence from public.factory_analytics_topics where brand_id=new.brand_id and topic_id=new.id;
   if found and not exists(select 1 from public.cfa_factory_intelligence_evidence(evidence.brand_id,evidence.series_id,evidence.period_end) current
     where current.publication=evidence.publication_id and current.ids=evidence.evidence_ids)
   then raise exception 'Refresh the follow-up evidence before approval' using errcode='22023'; end if;
 end if;
 return new;
end;
$$;
create trigger factory_check_feedback_review before update of state on public.factory_topics
 for each row execute function public.cfa_factory_check_feedback_review();

revoke all on function public.cfa_factory_intelligence_evidence(uuid,uuid,date),public.cfa_factory_intelligence(uuid,uuid,date),
 public.cfa_factory_propose_followup(uuid,uuid,uuid,date),public.cfa_factory_check_feedback_review()
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_intelligence(uuid,uuid,date),
 public.cfa_factory_propose_followup(uuid,uuid,uuid,date) to authenticated;

create function public.cfa_factory_schedule_forecast(p_brand uuid)
returns table(id uuid,expected_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_release_current_user_allowed() or not public.cfa_can_read_brand(p_brand)
 then raise exception 'Schedule access required' using errcode='42501'; end if;
 return query select s.id,
  (select min((candidate.day+s.local_time) at time zone s.zone)
   from (select greatest(s.starts_on,(now() at time zone s.zone)::date)+n as day from generate_series(0,7) n) candidate
   where s.enabled and candidate.day between s.starts_on and coalesce(s.ends_on,'infinity'::date)
    and extract(isodow from candidate.day)=any(s.weekdays)
    and (candidate.day+s.local_time) at time zone s.zone>now()
    and not exists(select 1 from public.factory_occurrences x where x.brand_id=p_brand and x.schedule_id=s.id and x.local_date=candidate.day))
 from public.factory_schedules s where s.brand_id=p_brand;
end;
$$;
revoke all on function public.cfa_factory_schedule_forecast(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_schedule_forecast(uuid) to authenticated;

create function public.cfa_factory_automation_notification()
returns trigger language plpgsql security definer set search_path='' as $$
declare notice text;
begin
 if old.stage is not distinct from new.stage then return new; end if;
 notice:=case new.stage when 'awaiting_editorial' then 'Scheduled topic needs editorial review'
   when 'awaiting_approval' then 'Scheduled episode needs plan approval'
   when 'reconciliation' then 'Scheduled render needs reconciliation'
   when 'awaiting_package_review' then 'Scheduled export needs package review'
   when 'completed' then 'Scheduled production reviewed and complete' end;
 if notice is not null then
   insert into public.notification_events(workspace_id,brand_id,recipient,category,title,target,source_key)
   select b.workspace_id,new.brand_id,p.actor_id,'production',notice,'/content-factory/schedules',
    'factory:'||new.schedule_id||':'||new.local_date||':'||new.stage
   from public.brands b join public.factory_automation_policies p on p.brand_id=b.id
    and p.series_id=new.series_id and p.revision=new.policy_revision where b.id=new.brand_id
   on conflict(source_key) do nothing;
 end if;
 return new;
end;
$$;
revoke all on function public.cfa_factory_automation_notification() from public,anon,authenticated,service_role;
create trigger factory_automation_notification after update of stage on public.factory_automation_runs
 for each row execute function public.cfa_factory_automation_notification();
commit;
