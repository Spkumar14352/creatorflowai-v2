-- Requires the Phase 2 timeline and media schema.
begin;

create function public.cfa_save_timeline(
  p_brand_id uuid, p_project_id uuid, p_base_id uuid, p_language text, p_master_id uuid, p_tracks jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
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

revoke all on function public.cfa_save_timeline(uuid,uuid,uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.cfa_save_timeline(uuid,uuid,uuid,text,uuid,jsonb) to authenticated;

commit;
