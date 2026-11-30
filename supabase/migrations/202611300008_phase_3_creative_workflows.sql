begin;

alter table public.studio_drafts add column brand_version_id uuid;
alter table public.studio_drafts add constraint studio_drafts_brand_version_fk
  foreign key (brand_id,brand_version_id) references public.brand_versions(brand_id,id);
alter table public.voiceover_segments add column draft_id uuid;
alter table public.voiceover_segments add constraint voiceover_segments_draft_fk
  foreign key (brand_id,draft_id) references public.studio_drafts(brand_id,id);

create function public.cfa_creative_writer(p_brand uuid, p_manager_only boolean)
returns uuid language sql security definer set search_path = '' as $$
  select b.id from public.brands b
  join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
  join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
  where b.id = p_brand and b.archived_at is null and bm.user_id = auth.uid()
    and (bm.role = 'manager' or (not p_manager_only and bm.role = 'creator'))
  for share of bm,wm;
$$;

create function public.cfa_verified_creative_asset(p_brand uuid, p_version uuid, p_category text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.asset_versions v join public.media_assets a on a.brand_id = v.brand_id and a.id = v.asset_id
    where v.id = p_version and v.brand_id = p_brand and a.archived_at is null and v.verified_at is not null
      and split_part(v.mime_type,'/',1) = p_category
  )
$$;

create function public.cfa_create_brand(p_workspace uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); brand_key uuid;
begin
  if not exists (select 1 from public.workspace_members where workspace_id = p_workspace
    and user_id = actor and role in ('owner','manager') for share)
  then raise exception 'Workspace management authority required' using errcode = '42501'; end if;
  if coalesce(length(trim(p_name)),0) not between 1 and 100
  then raise exception 'Invalid brand name' using errcode = '22023'; end if;
  insert into public.brands(workspace_id,name) values(p_workspace,trim(p_name)) returning id into brand_key;
  insert into public.brand_members(workspace_id,brand_id,user_id,role) values(p_workspace,brand_key,actor,'manager');
  return brand_key;
end;
$$;

create function public.cfa_save_brand_kit(p_brand uuid, p_base uuid, p_identity jsonb, p_voice jsonb, p_publishing jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  prior public.brand_versions%rowtype;
  version_key uuid;
  asset record;
  purpose text;
  color text;
begin
  if public.cfa_creative_writer(p_brand,true) is null
  then raise exception 'Brand management authority required' using errcode = '42501'; end if;
  if jsonb_typeof(p_identity) is distinct from 'object' or jsonb_typeof(p_voice) is distinct from 'object'
    or jsonb_typeof(p_publishing) is distinct from 'object'
    or length(p_identity::text) + length(p_voice::text) + length(p_publishing::text) > 20000
    or coalesce(length(trim(p_identity->>'name')),0) not between 1 and 100
  then raise exception 'Invalid brand identity' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_each(p_identity) where key <> 'assets' and jsonb_typeof(value) <> 'string')
    or exists (select 1 from jsonb_each(p_voice) where jsonb_typeof(value) <> 'string')
    or exists (select 1 from jsonb_each(p_publishing) where jsonb_typeof(value) <> 'string')
  then raise exception 'Invalid brand fields' using errcode = '22023'; end if;
  foreach color in array array['primary','secondary','background','accent'] loop
    if coalesce(p_identity->>color,'') !~ '^#[0-9a-fA-F]{6}$'
    then raise exception 'Invalid brand color' using errcode = '22023'; end if;
  end loop;
  if jsonb_typeof(coalesce(p_identity->'assets','{}')) is distinct from 'object'
  then raise exception 'Invalid brand assets' using errcode = '22023'; end if;
  for asset in select * from jsonb_each_text(coalesce(p_identity->'assets','{}')) loop
    purpose := asset.key;
    if purpose not in ('logo','intro','outro','watermark') or coalesce(asset.value,'') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then raise exception 'Invalid brand asset reference' using errcode = '22023'; end if;
    if not public.cfa_verified_creative_asset(p_brand, asset.value::uuid, case when purpose in ('intro','outro') then 'video' else 'image' end)
    then raise exception 'Brand asset is unavailable' using errcode = '22023'; end if;
  end loop;

  perform 1 from public.brands where id = p_brand and archived_at is null for update;
  if not found then raise exception 'Brand is unavailable' using errcode = 'P0002'; end if;
  select * into prior from public.brand_versions where brand_id = p_brand order by version_no desc limit 1;
  if prior.identity = p_identity and prior.voice_guidelines = p_voice and prior.publishing_defaults = p_publishing
  then return prior.id; end if;
  if prior.id is distinct from p_base then raise exception 'A newer Brand Kit exists' using errcode = '40001'; end if;
  insert into public.brand_versions(brand_id,version_no,identity,voice_guidelines,publishing_defaults)
    values(p_brand,coalesce(prior.version_no,0)+1,p_identity,p_voice,p_publishing) returning id into version_key;
  insert into public.brand_assets(brand_id,brand_version_id,asset_version_id,purpose)
    select p_brand,version_key,value::uuid,key from jsonb_each_text(coalesce(p_identity->'assets','{}'));
  update public.brands set name = trim(p_identity->>'name') where id = p_brand;
  return version_key;
end;
$$;

create function public.cfa_save_creative_draft(p_brand uuid, p_project uuid, p_studio text, p_base uuid,
  p_configuration jsonb, p_brand_version uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  prior public.studio_drafts%rowtype;
  draft_key uuid;
  item jsonb;
  image_key uuid;
  image_ref text;
  position integer := 0;
begin
  if public.cfa_creative_writer(p_brand,false) is null
  then raise exception 'Creative write authority required' using errcode = '42501'; end if;
  if p_studio is null or p_studio not in ('image','thumbnail','carousel','audio')
    or jsonb_typeof(p_configuration) is distinct from 'object' or length(p_configuration::text) > 60000
    or coalesce(length(trim(p_configuration->>'title')),0) not between 1 and 160
  then raise exception 'Invalid studio configuration' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_each(p_configuration)
    where key not in ('slides','fontSize','imagePosition','imageScale','speed') and jsonb_typeof(value) <> 'string')
    or exists (select 1 from jsonb_each(p_configuration)
      where key in ('fontSize','imagePosition','imageScale','speed') and jsonb_typeof(value) <> 'number')
    or coalesce(p_configuration->>'foreground','#FFFFFF') !~ '^#[0-9a-fA-F]{6}$'
    or coalesce(p_configuration->>'background','#151923') !~ '^#[0-9a-fA-F]{6}$'
    or coalesce(p_configuration->>'preset','square') not in ('square','portrait','wide')
  then raise exception 'Invalid studio fields' using errcode = '22023'; end if;
  if (p_configuration ? 'slides' and jsonb_typeof(p_configuration->'slides') is distinct from 'array')
    or coalesce((p_configuration->>'fontSize')::numeric,80) not between 24 and 130
    or coalesce((p_configuration->>'imagePosition')::numeric,72) not between 0 and 100
    or coalesce((p_configuration->>'imageScale')::numeric,100) not between 100 and 200
    or coalesce((p_configuration->>'speed')::numeric,1) not between 0.5 and 2
  then raise exception 'Invalid studio control values' using errcode = '22023'; end if;
  if p_brand_version is not null and not exists (
    select 1 from public.brand_versions where id = p_brand_version and brand_id = p_brand
  ) then raise exception 'Brand snapshot is unavailable' using errcode = '22023'; end if;

  if p_studio in ('thumbnail','carousel') then
    if jsonb_typeof(p_configuration->'slides') is distinct from 'array'
    then raise exception 'Invalid slide collection' using errcode = '22023'; end if;
    if jsonb_array_length(p_configuration->'slides') not between 1 and 20
    then raise exception 'Invalid slide count' using errcode = '22023'; end if;
    for item in select value from jsonb_array_elements(p_configuration->'slides') loop
      if jsonb_typeof(item) is distinct from 'object' then
        raise exception 'Invalid creative slide' using errcode = '22023';
      end if;
      if exists(select 1 from jsonb_each(item)
        where key not in ('fontSize','imagePosition','imageScale') and jsonb_typeof(value) <> 'string')
         or exists(select 1 from jsonb_each(item)
           where key in ('fontSize','imagePosition','imageScale') and jsonb_typeof(value) <> 'number')
         or coalesce(item->>'foreground','#FFFFFF') !~ '^#[0-9a-fA-F]{6}$'
         or coalesce(item->>'background','#151923') !~ '^#[0-9a-fA-F]{6}$'
         or coalesce(item->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
         or coalesce(length(trim(item->>'headline')),0) not between 1 and 160
         or coalesce(length(item->>'body'),0) > 1000
      then raise exception 'Invalid creative slide' using errcode = '22023'; end if;
      if coalesce((item->>'fontSize')::numeric,80) not between 24 and 130
        or coalesce((item->>'imagePosition')::numeric,72) not between 0 and 100
        or coalesce((item->>'imageScale')::numeric,100) not between 100 and 200
      then raise exception 'Invalid variation controls' using errcode='22023'; end if;
      image_ref := nullif(item->>'imageId','');
      if image_ref is not null then
        if image_ref !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then raise exception 'Invalid slide image' using errcode = '22023'; end if;
        if not public.cfa_verified_creative_asset(p_brand,image_ref::uuid,'image')
        then raise exception 'Slide image is unavailable' using errcode = '22023'; end if;
      end if;
    end loop;
    if (select count(distinct value->>'id') from jsonb_array_elements(p_configuration->'slides')) <>
      jsonb_array_length(p_configuration->'slides')
    then raise exception 'Duplicate slide identifier' using errcode='22023'; end if;
  elsif p_studio = 'audio' then
    if coalesce(p_configuration->>'language','') !~ '^[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$'
      or coalesce(length(trim(p_configuration->>'narration')),0) not between 1 and 5000
    then raise exception 'Invalid narration' using errcode = '22023'; end if;
  elsif coalesce(length(trim(p_configuration->>'prompt')),0) not between 1 and 3000
  then raise exception 'An image prompt is required' using errcode = '22023'; end if;

  image_ref := nullif(p_configuration->>'referenceId','');
  if image_ref is not null then
    if image_ref !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then raise exception 'Invalid source media' using errcode = '22023'; end if;
    if not public.cfa_verified_creative_asset(p_brand,image_ref::uuid,case when p_studio='audio' then 'audio' else 'image' end)
    then raise exception 'Source media is unavailable' using errcode = '22023'; end if;
  end if;

  perform 1 from public.projects where id = p_project and brand_id = p_brand and archived_at is null for update;
  if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;
  select * into prior from public.studio_drafts where brand_id = p_brand and project_id = p_project and studio = p_studio
    order by version_no desc limit 1;
  if prior.configuration = p_configuration and prior.brand_version_id is not distinct from p_brand_version then return prior.id; end if;
  if prior.id is distinct from p_base then raise exception 'A newer draft exists' using errcode = '40001'; end if;
  insert into public.studio_drafts(brand_id,project_id,studio,version_no,configuration,brand_version_id)
    values(p_brand,p_project,p_studio,coalesce(prior.version_no,0)+1,p_configuration,p_brand_version)
    returning id into draft_key;
  if p_studio = 'carousel' then
    for item in select value from jsonb_array_elements(p_configuration->'slides') loop
      image_key := nullif(item->>'imageId','')::uuid;
      insert into public.carousel_slides(brand_id,draft_id,position,layout,asset_version_id)
        values(p_brand,draft_key,position,item - 'imageId',image_key);
      position := position + 1;
    end loop;
  elsif p_studio = 'audio' then
    insert into public.voiceover_segments(brand_id,project_id,draft_id,language,narration,voice_configuration,output_version_id)
      values(p_brand,p_project,draft_key,p_configuration->>'language',p_configuration->>'narration',
        p_configuration - 'narration' - 'referenceId',nullif(p_configuration->>'referenceId','')::uuid);
  end if;
  return draft_key;
end;
$$;

create function public.cfa_save_pronunciation(p_brand uuid, p_language text, p_term text, p_pronunciation text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.cfa_creative_writer(p_brand,false) is null
  then raise exception 'Creative write authority required' using errcode = '42501'; end if;
  if coalesce(p_language,'') !~ '^[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$'
    or coalesce(length(trim(p_term)),0) not between 1 and 120
    or coalesce(length(trim(p_pronunciation)),0) not between 1 and 240
  then raise exception 'Invalid pronunciation entry' using errcode = '22023'; end if;
  insert into public.pronunciation_entries(brand_id,language,term,pronunciation)
    values(p_brand,lower(p_language),trim(p_term),trim(p_pronunciation))
    on conflict(brand_id,language,term) do update set pronunciation=excluded.pronunciation;
end;
$$;

create function public.cfa_audio_to_timeline(p_brand uuid, p_project uuid, p_draft uuid, p_duration integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare voice public.voiceover_segments%rowtype; previous public.timeline_versions%rowtype;
  edited jsonb; inherited_master uuid; track_start integer; localized public.timeline_versions%rowtype;
begin
  if public.cfa_creative_writer(p_brand,false) is null
  then raise exception 'Creative write authority required' using errcode = '42501'; end if;
  select * into voice from public.voiceover_segments where brand_id=p_brand and project_id=p_project and draft_id=p_draft;
  if not found or voice.output_version_id is null or not public.cfa_verified_creative_asset(p_brand,voice.output_version_id,'audio')
    or coalesce(p_duration,0) not between 100 and 90000
  then raise exception 'Verified audio and duration are required' using errcode = '22023'; end if;
  perform 1 from public.projects where id=p_project and brand_id=p_brand and archived_at is null for update;
  if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;
  select * into previous from public.timeline_versions where brand_id=p_brand and project_id=p_project order by version_no desc limit 1;
  select * into localized from public.timeline_versions
    where brand_id=p_brand and project_id=p_project and language=voice.language order by version_no desc limit 1;
  inherited_master := coalesce(localized.raw_master_version_id,previous.raw_master_version_id);
  if localized.id is not null then
    edited := localized.tracks;
  else
    -- Start a fresh language version with the same visual and branding layers.
    select coalesce(jsonb_agg(value),'[]') into edited from jsonb_array_elements(coalesce(previous.tracks,'[]'))
      where value->>'track' in ('video','branding');
  end if;
  if exists (select 1 from jsonb_array_elements(edited) where value->>'id'=p_draft::text)
  then return localized.id; end if;
  select coalesce(max((value->>'startMs')::integer + (value->>'durationMs')::integer),0) into track_start
    from jsonb_array_elements(edited) where value->>'track'='voiceover';
  return public.cfa_save_timeline(p_brand,p_project,previous.id,voice.language,inherited_master,
    edited || jsonb_build_array(jsonb_build_object('id',p_draft,'track','voiceover','assetVersionId',voice.output_version_id,
      'text',null,'startMs',track_start,'sourceMs',0,'durationMs',p_duration,'volume',100,'transition','cut')));
end;
$$;

create function public.cfa_create_brand_template(p_brand uuid,p_version uuid,p_name text,p_type text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare template_key uuid;
begin
  if public.cfa_creative_writer(p_brand,true) is null
  then raise exception 'Brand management authority required' using errcode='42501'; end if;
  if coalesce(length(trim(p_name)),0) not between 1 and 100
    or coalesce(p_type,'') not in ('thumbnail','carousel')
    or not exists(select 1 from public.brand_versions where id=p_version and brand_id=p_brand)
  then raise exception 'A valid brand version and template name are required' using errcode='22023'; end if;
  insert into public.brand_templates(brand_id,name,template_type,configuration)
    values(p_brand,trim(p_name),p_type,jsonb_build_object('brandVersionId',p_version)) returning id into template_key;
  return template_key;
end;
$$;
revoke all on function public.cfa_create_brand_template(uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cfa_create_brand_template(uuid,uuid,text,text) to authenticated;

revoke all on function public.cfa_creative_writer(uuid,boolean), public.cfa_verified_creative_asset(uuid,uuid,text)
  from public,anon,authenticated,service_role;
revoke all on function public.cfa_create_brand(uuid,text),public.cfa_save_brand_kit(uuid,uuid,jsonb,jsonb,jsonb),
  public.cfa_save_creative_draft(uuid,uuid,text,uuid,jsonb,uuid),public.cfa_save_pronunciation(uuid,text,text,text),
  public.cfa_audio_to_timeline(uuid,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.cfa_create_brand(uuid,text),public.cfa_save_brand_kit(uuid,uuid,jsonb,jsonb,jsonb),
  public.cfa_save_creative_draft(uuid,uuid,text,uuid,jsonb,uuid),public.cfa_save_pronunciation(uuid,text,text,text),
  public.cfa_audio_to_timeline(uuid,uuid,uuid,integer) to authenticated;

commit;
