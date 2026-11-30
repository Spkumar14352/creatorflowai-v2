begin;

create unique index exports_timeline_render_idx on public.exports(timeline_version_id)
  where export_type = 'timeline_mp4' and status in ('queued','processing','verified');

create function public.cfa_request_timeline_render(p_brand uuid, p_project uuid, p_timeline uuid)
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
    on conflict (timeline_version_id) where export_type = 'timeline_mp4' and status in ('queued','processing','verified')
    do nothing returning id into export_key;
  if export_key is null then
    select id into strict export_key from public.exports
      where timeline_version_id = p_timeline and brand_id = p_brand and project_id = p_project
        and export_type = 'timeline_mp4' and status in ('queued','processing','verified');
  end if;
  return export_key;
end;
$$;

create function public.cfa_claim_timeline_render()
returns uuid language plpgsql security definer set search_path = '' as $$
declare export_key uuid;
begin
  select id into export_key from public.exports where export_type = 'timeline_mp4' and status = 'queued'
    order by created_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.exports set status = 'processing' where id = export_key;
  return export_key;
end;
$$;

create function public.cfa_finish_timeline_render(p_export uuid, p_output uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare export_row public.exports%rowtype;
begin
  select * into export_row from public.exports where id = p_export and export_type = 'timeline_mp4' for update;
  if not found then raise exception 'Export is unavailable' using errcode = 'P0002'; end if;
  if (export_row.status = 'verified' and export_row.output_version_id = p_output)
    or (export_row.status = 'failed' and p_output is null) then return; end if;
  if export_row.status <> 'processing' then raise exception 'Export is not claimed' using errcode = '22023'; end if;
  if p_output is not null and (p_output <> p_export or not exists (
    select 1 from public.asset_versions v join public.media_assets a on a.brand_id = v.brand_id and a.id = v.asset_id
    where v.id = p_output and v.brand_id = export_row.brand_id and v.verified_at is not null
      and v.mime_type = 'video/mp4' and v.checksum ~ '^[0-9a-f]{64}$' and a.archived_at is null
  )) then raise exception 'Verified output is unavailable' using errcode = '22023'; end if;
  update public.exports set output_version_id = p_output,
    status = case when p_output is null then 'failed' else 'verified' end,
    verified_at = case when p_output is not null then now() end where id = p_export;
  if p_output is not null then
    insert into public.project_assets(brand_id,project_id,asset_version_id,purpose)
      values(export_row.brand_id,export_row.project_id,p_output,'timeline_export') on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.cfa_request_timeline_render(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_request_timeline_render(uuid,uuid,uuid) to authenticated;
revoke all on function public.cfa_claim_timeline_render(), public.cfa_finish_timeline_render(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.cfa_claim_timeline_render(), public.cfa_finish_timeline_render(uuid,uuid) to service_role;
commit;
