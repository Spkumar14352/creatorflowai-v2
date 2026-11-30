-- Requires the Phase 1 membership and Phase 2 blueprint schemas.
begin;

create function public.cfa_save_blueprint(
  p_brand_id uuid, p_project_id uuid, p_base_id uuid, p_scenes jsonb, p_review boolean
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  previous public.blueprint_versions%rowtype;
  snapshot jsonb;
  scene jsonb;
  draft_scene_key text;
  scene_id uuid;
  blueprint_key uuid;
  position integer := 0;
begin
  if actor is null or not exists (
    select 1 from public.brand_members member
    join public.workspace_members workspace_member using (workspace_id, user_id)
    join public.brands brand on brand.id = member.brand_id and brand.workspace_id = member.workspace_id
    where member.brand_id = p_brand_id and member.user_id = actor and brand.archived_at is null
      and (member.role = 'manager' or (member.role = 'creator' and not p_review) or (member.role = 'reviewer' and p_review))
    for share of member, workspace_member, brand
  ) then raise exception 'Storyboard write access is required' using errcode = '42501'; end if;

  if p_review is null or jsonb_typeof(p_scenes) is distinct from 'array' or length(p_scenes::text) > 160000 then
    raise exception 'Invalid storyboard' using errcode = '22023';
  end if;
  if jsonb_array_length(p_scenes) not between 1 and 60 then
    raise exception 'A storyboard must contain 1 to 60 scenes' using errcode = '22023';
  end if;
  for scene in select value from jsonb_array_elements(p_scenes) loop
    if jsonb_typeof(scene) is distinct from 'object' then
      raise exception 'A scene must be an object' using errcode = '22023';
    end if;
    if coalesce(scene->>'key', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or coalesce(scene->>'durationMs', '') !~ '^[0-9]{1,6}$'
       or coalesce(length(trim(scene->>'description')), 0) not between 1 and 2000
       or exists (select 1 from jsonb_each(scene - 'durationMs') where jsonb_typeof(value) <> 'string')
       or exists (select 1 from jsonb_object_keys(scene) as field
         where field not in ('key','chapter','description','imagePrompt','videoPrompt','characters','narration','camera','lighting','motion','durationMs')) then
      raise exception 'A scene contains invalid fields' using errcode = '22023';
    end if;
    if (scene->>'durationMs')::integer not between 500 and 600000 then
      raise exception 'Scene duration must be between 0.5 and 600 seconds' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct value->>'key') from jsonb_array_elements(p_scenes)) <> jsonb_array_length(p_scenes) then
    raise exception 'A scene can appear only once per storyboard' using errcode = '22023';
  end if;

  perform 1 from public.projects
    where id = p_project_id and brand_id = p_brand_id and archived_at is null for update;
  if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;

  select * into previous from public.blueprint_versions
    where project_id = p_project_id and brand_id = p_brand_id order by version_no desc limit 1;
  snapshot := jsonb_build_object('scenes', p_scenes);
  if previous.id is not null and previous.blueprint = snapshot and
      (not p_review or previous.reviewed_at is not null) then
    return previous.id;
  end if;
  if previous.id is distinct from p_base_id then
    raise exception 'A newer storyboard version exists' using errcode = '40001';
  end if;
  if p_review and (previous.id is null or previous.blueprint <> snapshot) then
    raise exception 'Save the exact storyboard before reviewing it' using errcode = '22023';
  end if;

  insert into public.blueprint_versions(brand_id, project_id, version_no, blueprint, content_hash, reviewed_by, reviewed_at)
    values (p_brand_id, p_project_id, coalesce(previous.version_no, 0) + 1, snapshot,
      encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex'),
      case when p_review then actor end, case when p_review then now() end)
    returning id into blueprint_key;

  for scene in select value from jsonb_array_elements(p_scenes) loop
    draft_scene_key := scene->>'key';
    insert into public.scenes(brand_id, project_id, scene_key)
      values (p_brand_id, p_project_id, draft_scene_key)
      on conflict (project_id, scene_key) do nothing;
    select id into strict scene_id from public.scenes
      where brand_id = p_brand_id and project_id = p_project_id and scenes.scene_key = draft_scene_key;
    insert into public.blueprint_scenes(brand_id, project_id, blueprint_version_id, scene_id, position, chapter, duration_ms, direction)
      values (p_brand_id, p_project_id, blueprint_key, scene_id, position, nullif(scene->>'chapter', ''),
        (scene->>'durationMs')::integer, scene - 'key' - 'chapter' - 'durationMs');
    position := position + 1;
  end loop;
  return blueprint_key;
end;
$$;

revoke all on function public.cfa_save_blueprint(uuid,uuid,uuid,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.cfa_save_blueprint(uuid,uuid,uuid,jsonb,boolean) to authenticated;

commit;
