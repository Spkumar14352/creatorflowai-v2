-- Requires the Phase 1 membership tables and the Phase 2 media tables.
begin;

create function public.cfa_ingest_media(
  p_actor uuid, p_brand_id uuid, p_asset_id uuid, p_version_id uuid,
  p_name text, p_category text, p_mime_type text, p_size bigint, p_checksum text,
  p_finalize boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target_asset uuid := coalesce(p_asset_id, p_version_id);
  existing public.asset_versions%rowtype;
  parent public.asset_versions%rowtype;
  extension text;
begin
  if p_actor is null or not exists (
    select 1 from public.brand_members member
    join public.workspace_members workspace_member using (workspace_id, user_id)
    join public.brands brand on brand.id = member.brand_id and brand.workspace_id = member.workspace_id
    where member.brand_id = p_brand_id and member.user_id = p_actor
      and member.role in ('manager', 'creator') and brand.archived_at is null
    for share of member, workspace_member, brand
  ) then
    raise exception 'Media write access is required' using errcode = '42501';
  end if;

  extension := case p_mime_type
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    when 'video/mp4' then 'mp4'
    when 'audio/wav' then 'wav'
  end;
  if p_version_id is null or p_finalize is null or extension is null
     or coalesce(p_size, 0) not between 1 and 8388608
     or coalesce(p_checksum, '') !~ '^[0-9a-f]{64}$'
     or coalesce(length(trim(p_name)), 0) not between 1 and 120
     or coalesce(p_category, '') <> split_part(p_mime_type, '/', 1) then
    raise exception 'Invalid media metadata' using errcode = '22023';
  end if;

  if p_asset_id is null and not p_finalize then
    insert into public.media_assets(id, brand_id, name, category)
      values (target_asset, p_brand_id, trim(p_name), p_category)
      on conflict (id) do nothing;
  end if;

  perform 1 from public.media_assets
    where id = target_asset and brand_id = p_brand_id and category = p_category and archived_at is null
    for update;
  if not found then raise exception 'Asset is unavailable' using errcode = 'P0002'; end if;

  select * into existing from public.asset_versions where id = p_version_id;
  if found then
    if existing.brand_id <> p_brand_id or existing.asset_id <> target_asset
       or existing.checksum is distinct from p_checksum or existing.mime_type <> p_mime_type
       or existing.size_bytes is distinct from p_size then
      raise exception 'Upload identifier is already in use' using errcode = '23505';
    end if;
    if p_finalize and existing.verified_at is null then
      update public.asset_versions set verified_at = now()
        where id = p_version_id returning * into existing;
    end if;
  elsif p_finalize then
    raise exception 'Upload version is unavailable' using errcode = 'P0002';
  else
    select * into parent from public.asset_versions
      where brand_id = p_brand_id and asset_id = target_asset
      order by version_no desc limit 1;
    insert into public.asset_versions(
      id, brand_id, asset_id, parent_version_id, version_no, storage_path,
      mime_type, size_bytes, checksum, metadata
    ) values (
      p_version_id, p_brand_id, target_asset, parent.id, coalesce(parent.version_no, 0) + 1,
      p_brand_id::text || '/' || target_asset::text || '/' || p_version_id::text || '/source.' || extension,
      p_mime_type, p_size, p_checksum,
      jsonb_build_object('original_name', trim(p_name))
    ) returning * into existing;
  end if;

  return jsonb_build_object(
    'assetId', target_asset, 'versionId', p_version_id, 'path', existing.storage_path,
    'verified', existing.verified_at is not null
  );
end;
$$;

revoke all on function public.cfa_ingest_media(uuid,uuid,uuid,uuid,text,text,text,bigint,text,boolean)
from public, anon, authenticated;
grant execute on function public.cfa_ingest_media(uuid,uuid,uuid,uuid,text,text,text,bigint,text,boolean)
to service_role;

commit;
