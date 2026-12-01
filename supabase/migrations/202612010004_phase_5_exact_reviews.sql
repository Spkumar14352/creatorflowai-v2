begin;

alter table public.review_requests
  add column output_version_id uuid,
  add column file_checksum text check (file_checksum ~ '^[0-9a-f]{64}$'),
  add column assigned_reviewer_id uuid references auth.users(id) on delete set null,
  add column predecessor_id uuid,
  add column reviewed_metadata jsonb not null default '{}',
  add constraint review_output_fk foreign key(brand_id,output_version_id) references public.asset_versions(brand_id,id),
  add constraint review_predecessor_fk foreign key(brand_id,predecessor_id) references public.review_requests(brand_id,id);
alter table public.review_decisions add column review_checks jsonb not null default '{}';
create index review_exact_output_idx on public.review_requests(output_version_id);
create index review_decision_request_idx on public.review_decisions(request_id,created_at,id);

create table public.review_comments (
  id uuid primary key,
  created_at timestamptz not null default now(),
  brand_id uuid not null,
  request_id uuid not null,
  author_id uuid references auth.users(id) on delete set null,
  body text not null check(length(trim(body)) between 1 and 4000),
  timestamp_ms integer check(timestamp_ms between 0 and 86400000),
  foreign key(brand_id,request_id) references public.review_requests(brand_id,id)
);
alter table public.review_comments enable row level security;
revoke all on public.review_comments from public,anon,authenticated,service_role;
grant select on public.review_comments to authenticated;
create index review_comments_request_idx on public.review_comments(brand_id,request_id,created_at,id);
create policy review_comments_read on public.review_comments for select to authenticated using(public.cfa_can_read_brand(brand_id));

-- Trusted generation/publishing services cannot create human decisions directly.
revoke insert,update,delete,truncate on public.review_requests,public.review_decisions from public,anon,authenticated,service_role;

create function public.cfa_review_role(p_brand uuid,p_user uuid)
returns text language sql security definer set search_path='' as $$
  select bm.role from public.brand_members bm
  join public.workspace_members wm on wm.workspace_id=bm.workspace_id and wm.user_id=bm.user_id
  join public.brands b on b.id=bm.brand_id and b.workspace_id=bm.workspace_id
  where bm.brand_id=p_brand and bm.user_id=p_user and b.archived_at is null
  for share of bm,wm,b
$$;

create function public.cfa_reviewers(p_brand uuid)
returns table(id uuid,display_name text,role text)
language sql stable security definer set search_path='' as $$
  select bm.user_id,coalesce(nullif(trim(profile.display_name),''),'Reviewer ' || left(bm.user_id::text,8)),bm.role
  from public.brand_members bm
  join public.workspace_members wm on wm.workspace_id=bm.workspace_id and wm.user_id=bm.user_id
  join public.brands b on b.id=bm.brand_id and b.workspace_id=bm.workspace_id
  left join public.profiles profile on profile.user_id=bm.user_id
  where public.cfa_can_read_brand(p_brand) and bm.brand_id=p_brand and b.archived_at is null
    and bm.role in ('manager','reviewer')
  order by 2,1
$$;

create function public.cfa_request_review(
  p_brand uuid,p_id uuid,p_export uuid,p_asset uuid,p_project uuid,p_reviewer uuid,
  p_predecessor uuid,p_metadata jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); artifact public.asset_versions%rowtype; output public.exports%rowtype;
  prior public.review_requests%rowtype; existing public.review_requests%rowtype; project_key uuid; export_key uuid; metadata jsonb;
begin
  if coalesce(public.cfa_review_role(p_brand,actor),'') not in ('manager','creator')
    then raise exception 'Review submission requires write access' using errcode='42501'; end if;
  if p_id is null or (p_export is null)=(p_asset is null)
    or coalesce(public.cfa_review_role(p_brand,p_reviewer),'') not in ('manager','reviewer')
    or jsonb_typeof(p_metadata) is distinct from 'object' or length(p_metadata::text)>16000
    then raise exception 'Choose an exact artifact and an eligible reviewer' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each(p_metadata)
    where key not in ('title','description','licensing') or jsonb_typeof(value)<>'string')
    or coalesce(length(trim(p_metadata->>'title')),0) not between 1 and 160
    then raise exception 'Invalid review metadata' using errcode='22023'; end if;

  select * into existing from public.review_requests where id=p_id and brand_id=p_brand;
  if found then
    if existing.requested_by=actor and existing.assigned_reviewer_id=p_reviewer and
      existing.predecessor_id is not distinct from p_predecessor and existing.reviewed_metadata->'submitted'=p_metadata
      and ((p_export is not null and existing.export_id=p_export) or
           (p_asset is not null and existing.output_version_id=p_asset and existing.reviewed_metadata->>'projectId'=p_project::text))
      then return existing.id; end if;
    raise exception 'Review identifier already used' using errcode='23505';
  end if;

  if p_export is not null then
    select * into output from public.exports where id=p_export and brand_id=p_brand and status='verified'
      and verified_at is not null for share;
    if not found then raise exception 'Verified export unavailable' using errcode='P0002'; end if;
    project_key:=output.project_id;
    p_asset:=output.output_version_id;
    export_key:=output.id;
  else
    project_key:=p_project;
  end if;

  perform 1 from public.projects where id=project_key and brand_id=p_brand and archived_at is null for share;
  if not found then raise exception 'An active linked project is required' using errcode='P0002'; end if;
  select v.* into artifact from public.asset_versions v join public.media_assets a on a.brand_id=v.brand_id and a.id=v.asset_id
    where v.id=p_asset and v.brand_id=p_brand and v.verified_at is not null and a.archived_at is null
      and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes>0 for share of v,a;
  if not found then raise exception 'Verified artifact with a checksum is required' using errcode='22023'; end if;

  if p_predecessor is not null then
    select r.* into prior from public.review_requests r join public.exports e on e.id=r.export_id and e.brand_id=r.brand_id
      where r.id=p_predecessor and r.brand_id=p_brand and e.project_id=project_key for share of r;
    if not found or not exists(select 1 from public.review_decisions d where d.request_id=prior.id and d.brand_id=p_brand
      and d.decision in ('changes_requested','rejected','revoked'))
      then raise exception 'The earlier review cannot be resubmitted' using errcode='22023'; end if;
    if prior.file_checksum=artifact.checksum and prior.reviewed_metadata->'submitted'=p_metadata
      then raise exception 'Resubmission requires a revised file or metadata' using errcode='22023'; end if;
  end if;

  if export_key is null then
    insert into public.exports(brand_id,project_id,output_version_id,export_type,status,verified_at,settings)
      values(p_brand,project_key,artifact.id,'review_asset','verified',now(),'{}') returning id into export_key;
  end if;
  metadata:=jsonb_build_object('submitted',p_metadata,'projectId',project_key,'mimeType',artifact.mime_type,
    'sizeBytes',artifact.size_bytes,'exportSettings',coalesce(output.settings,'{}'));
  insert into public.review_requests(id,brand_id,export_id,requested_by,checklist,output_version_id,file_checksum,
    assigned_reviewer_id,predecessor_id,reviewed_metadata)
    values(p_id,p_brand,export_key,actor,'{}',artifact.id,artifact.checksum,p_reviewer,p_predecessor,metadata);
  return p_id;
end;
$$;

create function public.cfa_review_comment(p_brand uuid,p_review uuid,p_id uuid,p_body text,p_timestamp integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.review_requests%rowtype;
begin
  if coalesce(public.cfa_review_role(p_brand,actor),'') not in ('manager','creator','reviewer')
    then raise exception 'Review feedback access required' using errcode='42501'; end if;
  select * into entry from public.review_requests where id=p_review and brand_id=p_brand and output_version_id is not null;
  if not found then raise exception 'Review unavailable' using errcode='P0002'; end if;
  if p_id is null or coalesce(length(trim(p_body)),0) not between 1 and 4000
    or (p_timestamp is not null and (p_timestamp not between 0 and 86400000
      or coalesce(entry.reviewed_metadata->>'mimeType','') not like 'video/%'))
    then raise exception 'Invalid review comment' using errcode='22023'; end if;
  insert into public.review_comments(id,brand_id,request_id,author_id,body,timestamp_ms)
    values(p_id,p_brand,p_review,actor,trim(p_body),p_timestamp) on conflict(id) do nothing;
  if not exists(select 1 from public.review_comments where id=p_id and brand_id=p_brand and request_id=p_review and author_id=actor
    and body=trim(p_body) and timestamp_ms is not distinct from p_timestamp)
    then raise exception 'Comment identifier already used' using errcode='23505'; end if;
  return p_id;
end;
$$;

create function public.cfa_review_decide(p_brand uuid,p_review uuid,p_id uuid,p_decision text,p_checks jsonb,p_feedback text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); entry public.review_requests%rowtype; latest text; artifact public.asset_versions%rowtype;
begin
  if coalesce(public.cfa_review_role(p_brand,actor),'') not in ('manager','reviewer')
    then raise exception 'Human reviewer access required' using errcode='42501'; end if;
  select * into entry from public.review_requests where id=p_review and brand_id=p_brand and output_version_id is not null for update;
  if not found or entry.assigned_reviewer_id is distinct from actor
    then raise exception 'Only the assigned reviewer may decide' using errcode='42501'; end if;
  if p_id is null or coalesce(p_decision,'') not in ('approved','changes_requested','rejected','revoked')
    or jsonb_typeof(p_checks) is distinct from 'object' or length(p_checks::text)>2000
    or length(coalesce(p_feedback,''))>4000 or (p_decision<>'approved' and coalesce(length(trim(p_feedback)),0)=0)
    then raise exception 'Invalid decision or required feedback missing' using errcode='22023'; end if;
  if exists(select 1 from public.review_decisions where id=p_id and request_id=p_review and brand_id=p_brand and reviewer_id=actor
    and decision=p_decision and review_checks=p_checks and feedback is not distinct from p_feedback)
    then return p_id; end if;
  select decision into latest from public.review_decisions where request_id=p_review and brand_id=p_brand
    order by created_at desc,id desc limit 1;
  if (p_decision='revoked' and latest is distinct from 'approved') or (p_decision<>'revoked' and latest is not null)
    then raise exception 'Review already has a decision' using errcode='22023'; end if;

  if p_decision='approved' then
    if not p_checks @> '{"quality":true,"language":true,"brand":true,"metadata":true,"rights":true,"exactVersion":true}'
      then raise exception 'Confirm the quality and exact-version checklist' using errcode='22023'; end if;
    select v.* into artifact from public.exports e join public.asset_versions v on v.id=e.output_version_id and v.brand_id=e.brand_id
      join public.media_assets a on a.id=v.asset_id and a.brand_id=v.brand_id
      where e.id=entry.export_id and e.brand_id=p_brand and e.status='verified' and e.verified_at is not null
        and a.archived_at is null and v.verified_at is not null
        and v.id=entry.output_version_id and v.checksum=entry.file_checksum
        and e.settings=entry.reviewed_metadata->'exportSettings' for share of e,v,a;
    if not found then raise exception 'Exact reviewed artifact is unavailable' using errcode='22023'; end if;
  end if;
  insert into public.review_decisions(id,brand_id,request_id,export_id,reviewer_id,decision,file_checksum,feedback,review_checks)
    values(p_id,p_brand,p_review,entry.export_id,actor,p_decision,entry.file_checksum,p_feedback,p_checks);
  return p_id;
end;
$$;

create function public.cfa_protect_reviewed_output()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new is not distinct from old then return new; end if;
  if tg_table_name='asset_versions' then
    if exists(select 1 from public.review_requests where output_version_id=old.id) then
      raise exception 'Create a new asset version for reviewed content' using errcode='22023';
    end if;
  else
    if exists(select 1 from public.review_requests where export_id=old.id and output_version_id is not null) then
      raise exception 'Create a new export for reviewed content' using errcode='22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger asset_exact_review_guard before update on public.asset_versions
  for each row execute function public.cfa_protect_reviewed_output();
create trigger export_exact_review_guard before update on public.exports
  for each row execute function public.cfa_protect_reviewed_output();

revoke all on function public.cfa_review_role(uuid,uuid),public.cfa_protect_reviewed_output() from public,anon,authenticated,service_role;
revoke all on function public.cfa_reviewers(uuid),public.cfa_request_review(uuid,uuid,uuid,uuid,uuid,uuid,uuid,jsonb),
  public.cfa_review_comment(uuid,uuid,uuid,text,integer),public.cfa_review_decide(uuid,uuid,uuid,text,jsonb,text)
from public,anon,authenticated,service_role;
grant execute on function public.cfa_reviewers(uuid),public.cfa_request_review(uuid,uuid,uuid,uuid,uuid,uuid,uuid,jsonb),
  public.cfa_review_comment(uuid,uuid,uuid,text,integer),public.cfa_review_decide(uuid,uuid,uuid,text,jsonb,text) to authenticated;
commit;
