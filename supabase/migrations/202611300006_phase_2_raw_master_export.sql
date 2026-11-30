-- Requires the Phase 2 media, timeline, and export relations.
begin;

create unique index exports_raw_master_timeline_idx on public.exports(timeline_version_id)
  where export_type = 'raw_master_mp4' and status = 'verified';

create function public.cfa_export_raw_master(p_brand uuid, p_project uuid, p_timeline uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  source_id uuid;
  export_key uuid;
begin
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor and bm.role in ('manager','creator')
    for share of b,bm,wm
  ) then raise exception 'Export authority is required' using errcode = '42501'; end if;

  select v.id into source_id from public.timeline_versions t
  join public.projects p on p.brand_id = t.brand_id and p.id = t.project_id
  join public.asset_versions v on v.brand_id = t.brand_id and v.id = t.raw_master_version_id
  join public.media_assets a on a.brand_id = v.brand_id and a.id = v.asset_id
  where t.id = p_timeline and t.project_id = p_project and t.brand_id = p_brand
    and p.archived_at is null and a.archived_at is null and v.verified_at is not null
    and v.mime_type = 'video/mp4' and v.checksum ~ '^[0-9a-f]{64}$'
  for share of t,p,v,a;
  if not found then raise exception 'Verified raw visual master is unavailable' using errcode = 'P0002'; end if;

  insert into public.exports(brand_id,project_id,timeline_version_id,output_version_id,export_type,status,verified_at,settings)
    values(p_brand,p_project,p_timeline,source_id,'raw_master_mp4','verified',now(),jsonb_build_object('mode','reuse_source'))
    on conflict (timeline_version_id) where export_type = 'raw_master_mp4' and status = 'verified' do nothing
    returning id into export_key;
  if export_key is null then
    select id into strict export_key from public.exports
      where timeline_version_id = p_timeline and brand_id = p_brand and project_id = p_project
        and output_version_id = source_id and export_type = 'raw_master_mp4' and status = 'verified';
  end if;
  return export_key;
end;
$$;

revoke all on function public.cfa_export_raw_master(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_export_raw_master(uuid,uuid,uuid) to authenticated;
commit;
