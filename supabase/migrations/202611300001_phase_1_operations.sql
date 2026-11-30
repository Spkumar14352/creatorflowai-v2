-- Phase 1 application operations. Apply after 202611290001_foundation.sql.
BEGIN;

create function public.cfa_onboard(p_workspace text, p_brand text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  workspace_key uuid;
  brand_key uuid;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if coalesce(length(trim(p_workspace)), 0) not between 1 and 100 or
     coalesce(length(trim(p_brand)), 0) not between 1 and 100 then
    raise exception 'Workspace and brand names must be 1 to 100 characters' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));
  if exists (select 1 from public.workspace_members where user_id = actor) then
    raise exception 'Your account already belongs to a workspace' using errcode = '23505';
  end if;

  insert into public.profiles(user_id) values (actor) on conflict (user_id) do nothing;
  insert into public.user_preferences(user_id) values (actor) on conflict (user_id) do nothing;
  insert into public.workspaces(name, created_by) values (trim(p_workspace), actor) returning id into workspace_key;
  insert into public.workspace_members(workspace_id, user_id, role) values (workspace_key, actor, 'owner');
  insert into public.brands(workspace_id, name) values (workspace_key, trim(p_brand)) returning id into brand_key;
  insert into public.brand_members(workspace_id, brand_id, user_id, role)
    values (workspace_key, brand_key, actor, 'manager');
  insert into public.credit_accounts(workspace_id) values (workspace_key);
  return brand_key;
end;
$$;

create function public.cfa_write_project(
  p_brand_id uuid, p_action text, p_project_id uuid default null,
  p_name text default null, p_content_type text default null, p_brief jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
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
       p_brief->>'language' not in ('en', 'te', 'hi', 'other') then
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

create function public.cfa_organize_project(
  p_brand_id uuid, p_action text, p_project_id uuid default null,
  p_folder_id uuid default null, p_folder_name text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  role_name text;
begin
  select member.role into role_name
    from public.brand_members member
    join public.workspace_members workspace_member using (workspace_id, user_id)
    join public.brands brand on brand.id = member.brand_id and brand.workspace_id = member.workspace_id
    where member.brand_id = p_brand_id and member.user_id = actor and brand.archived_at is null
    for share of member, workspace_member, brand;

  if role_name is null or (p_action in ('create_folder', 'move') and role_name not in ('manager', 'creator')) then
    raise exception 'Project organization access is required' using errcode = '42501';
  end if;

  if p_action = 'create_folder' then
    if coalesce(length(trim(p_folder_name)), 0) not between 1 and 100 then
      raise exception 'Invalid folder name' using errcode = '22023';
    end if;
    insert into public.project_folders(brand_id, name) values (p_brand_id, trim(p_folder_name));
    return;
  end if;

  perform 1 from public.projects where brand_id = p_brand_id and id = p_project_id for update;
  if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;

  case p_action
    when 'move' then
      update public.projects set folder_id = p_folder_id
        where brand_id = p_brand_id and id = p_project_id and archived_at is null;
      if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;
    when 'favorite' then
      insert into public.project_favorites(brand_id, project_id, user_id)
        values (p_brand_id, p_project_id, actor) on conflict (project_id, user_id) do nothing;
    when 'unfavorite' then
      delete from public.project_favorites
        where brand_id = p_brand_id and project_id = p_project_id and user_id = actor;
    else raise exception 'Invalid organization action' using errcode = '22023';
  end case;
end;
$$;

revoke all on function public.cfa_onboard(text,text) from public, anon, authenticated;
revoke all on function public.cfa_write_project(uuid,text,uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.cfa_onboard(text,text) to authenticated;
grant execute on function public.cfa_write_project(uuid,text,uuid,text,text,jsonb) to authenticated;

revoke all on function public.cfa_organize_project(uuid,text,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.cfa_organize_project(uuid,text,uuid,uuid,text) to authenticated;

COMMIT;
