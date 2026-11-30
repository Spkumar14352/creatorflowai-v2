-- Incremental Batch A. Apply after the reviewed Phase 2 schema.
begin;

create table public.production_reservations (
  job_id uuid primary key references public.generation_jobs(id),
  account_id uuid not null references public.credit_accounts(id),
  pricing_id uuid not null references public.pricing_rates(id),
  provider text not null,
  provider_model text not null,
  credits numeric(20,6) not null check (credits >= 0),
  actual_credits numeric(20,6) check (actual_credits between 0 and credits),
  retry_of uuid unique references public.generation_jobs(id),
  retry_safe boolean not null default false,
  closed_at timestamptz
);
alter table public.production_reservations enable row level security;
revoke all on public.production_reservations from public, anon, authenticated, service_role;
create index credit_ledger_account_idx on public.credit_ledger(account_id);
create index generation_job_queued_idx on public.generation_jobs(created_at,id) where status = 'queued';

create function public.cfa_scene_offers(p_brand uuid)
returns table(model_id uuid, provider text, model_key text, price_id uuid, credits numeric)
language sql stable security definer set search_path = '' as $$
  select m.id, m.provider, m.model_key, p.id, p.rate
  from public.provider_models m
  join public.pricing_rates p on p.model_id = m.id
  where public.cfa_can_read_brand(p_brand)
    and m.enabled and m.verified_at <= now() and m.capability = 'scene_video'
    and m.provider = 'replicate' and m.model_key ~ '^[0-9a-f]{64}$'
    and m.capabilities->>'worker_ready' = 'true'
    and p.unit = 'credit_per_scene' and p.verified_at <= now() and p.valid_from <= now()
    and (p.valid_until is null or p.valid_until > now());
$$;

create function public.cfa_submit_scene(
  p_brand uuid, p_project uuid, p_blueprint uuid, p_scene uuid,
  p_price uuid, p_expected_credits numeric, p_request uuid, p_retry_of uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  scope_workspace uuid;
  account_key uuid;
  model_key uuid;
  pinned_provider text;
  pinned_model text;
  price numeric;
  available numeric;
  existing public.generation_jobs%rowtype;
  job_key uuid;
begin
  select b.workspace_id into scope_workspace
  from public.brands b
  join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
  join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
  where b.id = p_brand and b.archived_at is null and bm.user_id = actor
    and bm.role = 'manager' and wm.role in ('owner','manager','billing')
  for share of b,bm,wm;
  if not found then raise exception 'Paid production approval requires brand and billing authority' using errcode = '42501'; end if;
  if p_request is null or p_expected_credits is null then
    raise exception 'Explicit price approval is required' using errcode = '22023';
  end if;
  perform 1 from public.projects where brand_id = p_brand and id = p_project and archived_at is null for share;
  if not found then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;

  select id into account_key from public.credit_accounts where workspace_id = scope_workspace for update;
  if not found then raise exception 'Credit account is unavailable' using errcode = 'P0002'; end if;
  select * into existing from public.generation_jobs where idempotency_key = 'scene:' || p_request::text;
  if found then
    if existing.brand_id = p_brand and existing.project_id = p_project and existing.blueprint_version_id = p_blueprint
      and existing.scene_id = p_scene and existing.approved_by = actor and exists (
        select 1 from public.production_reservations r where r.job_id = existing.id
          and r.pricing_id = p_price and r.credits = p_expected_credits and r.retry_of is not distinct from p_retry_of
      ) then return existing.id; end if;
    raise exception 'Request ID is already in use' using errcode = '23505';
  end if;

  if not exists (
    select 1 from public.blueprint_versions v
    join public.blueprint_scenes s on s.blueprint_version_id = v.id
      and s.brand_id = v.brand_id and s.project_id = v.project_id
    where v.brand_id = p_brand and v.project_id = p_project and v.id = p_blueprint
      and v.reviewed_at is not null and v.reviewed_by is not null and s.scene_id = p_scene
  ) then raise exception 'Choose a scene from a reviewed storyboard' using errcode = '22023'; end if;

  if p_retry_of is not null and not exists (
    select 1 from public.generation_jobs j join public.production_reservations r on r.job_id = j.id
    where j.id = p_retry_of and j.brand_id = p_brand and j.project_id = p_project
      and j.blueprint_version_id = p_blueprint and j.scene_id = p_scene
      and j.status = 'failed' and r.closed_at is not null and r.retry_safe
  ) then raise exception 'The earlier attempt is not cleared for retry' using errcode = '22023'; end if;

  select offer.model_id, offer.provider, offer.model_key, offer.credits into model_key,pinned_provider,pinned_model,price
    from public.cfa_scene_offers(p_brand) offer where offer.price_id = p_price;
  if not found or price is distinct from p_expected_credits then
    raise exception 'Price or model availability changed' using errcode = '22023';
  end if;
  select coalesce(sum(available_delta),0) into available from public.credit_ledger where account_id = account_key;
  if available < price then raise exception 'Insufficient available credits' using errcode = 'P0001'; end if;

  insert into public.generation_jobs(brand_id, project_id, blueprint_version_id, scene_id,
    job_type, model_id, status, idempotency_key, approved_by, approved_at)
  values (p_brand, p_project, p_blueprint, p_scene, 'scene_video', model_key,
    'queued', 'scene:' || p_request::text, actor, now()) returning id into job_key;
  insert into public.production_reservations(job_id,account_id,pricing_id,provider,provider_model,credits,retry_of)
    values(job_key,account_key,p_price,pinned_provider,pinned_model,price,p_retry_of);
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(account_key,'reserve',-price,price,'production:reserve:'||job_key,job_key::text);
  insert into public.job_events(brand_id,job_id,event_type,safe_details)
    values(p_brand,job_key,'queued',jsonb_build_object('retryOf',p_retry_of));
  return job_key;
end;
$$;

create function public.cfa_claim_scene(p_provider text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.generation_jobs%rowtype;
  selected_scene public.blueprint_scenes%rowtype;
  selected_model public.provider_models%rowtype;
begin
  select j.* into job from public.generation_jobs j
  join public.provider_models m on m.id = j.model_id
  join public.production_reservations r on r.job_id = j.id
  where j.status = 'queued' and j.job_type = 'scene_video' and r.provider = p_provider
    and m.provider = r.provider and m.model_key = r.provider_model
    and m.enabled and m.verified_at <= now() and m.capabilities->>'worker_ready' = 'true'
    and r.closed_at is null
  order by j.created_at,j.id limit 1 for update of j skip locked;
  if not found then return null; end if;
  select * into strict selected_scene from public.blueprint_scenes
    where blueprint_version_id = job.blueprint_version_id and scene_id = job.scene_id;
  select * into strict selected_model from public.provider_models where id = job.model_id;
  update public.generation_jobs set status = 'processing' where id = job.id;
  insert into public.job_attempts(brand_id,job_id,attempt_no,state) values(job.brand_id,job.id,1,'claimed');
  insert into public.job_events(brand_id,job_id,event_type) values(job.brand_id,job.id,'claimed');
  return jsonb_build_object('id',job.id,'brandId',job.brand_id,'model',selected_model.model_key,
    'blueprintId',job.blueprint_version_id,'sceneId',job.scene_id,'durationMs',selected_scene.duration_ms,
    'direction',selected_scene.direction);
end;
$$;

create function public.cfa_report_scene(
  p_job uuid, p_external_ref text, p_progress integer default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.generation_jobs%rowtype;
begin
  select * into job from public.generation_jobs where id = p_job and status = 'processing' for update;
  if not found or coalesce(length(trim(p_external_ref)),0) not between 1 and 200 or
    (p_progress is not null and p_progress not between 0 and 99) then
    raise exception 'Invalid provider report' using errcode = '22023';
  end if;
  update public.job_attempts set external_job_id = p_external_ref,state = 'submitted'
    where job_id = p_job and attempt_no = 1 and (external_job_id is null or external_job_id = p_external_ref);
  if not found then raise exception 'Provider reference changed' using errcode = '22023'; end if;
  update public.generation_jobs set progress = greatest(progress,p_progress) where id = job.id;
end;
$$;

create function public.cfa_close_scene(
  p_job uuid, p_actual numeric, p_output uuid, p_retry_safe boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  job public.generation_jobs%rowtype;
  reservation public.production_reservations%rowtype;
  finished_status text := case when p_output is null then 'failed' else 'completed' end;
begin
  select * into job from public.generation_jobs where id = p_job for update;
  select * into reservation from public.production_reservations where job_id = p_job for update;
  if reservation.job_id is null or job.id is null or p_actual is null or p_retry_safe is null
    or p_actual < 0 or p_actual > reservation.credits or round(p_actual,6) <> p_actual
    or (p_retry_safe and (p_actual <> 0 or p_output is not null)) then
    raise exception 'Invalid production reconciliation' using errcode = '22023';
  end if;
  if reservation.closed_at is not null then
    if reservation.actual_credits = p_actual and job.output_version_id is not distinct from p_output
      and reservation.retry_safe = p_retry_safe then return; end if;
    raise exception 'This job was already reconciled' using errcode = '22023';
  end if;
  if job.status <> 'processing' then raise exception 'Job is not claimed' using errcode = '22023'; end if;
  if (p_actual > 0 or p_output is not null) and not exists (
    select 1 from public.job_attempts
    where job_id = p_job and attempt_no = 1 and external_job_id is not null
  ) then raise exception 'A confirmed provider reference is required' using errcode = '22023'; end if;
  if p_output is not null and not exists (
    select 1 from public.asset_versions v join public.media_assets a on a.brand_id = v.brand_id and a.id = v.asset_id
    where v.id = p_output and v.brand_id = job.brand_id and v.verified_at is not null
      and v.mime_type = 'video/mp4' and a.archived_at is null
  ) then raise exception 'Verified output is unavailable' using errcode = '22023'; end if;

  perform 1 from public.credit_accounts where id = reservation.account_id for update;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(reservation.account_id,case when p_actual = 0 then 'release' else 'settle' end,
      reservation.credits-p_actual,-reservation.credits,'production:close:'||job.id,job.id::text);
  update public.production_reservations set actual_credits = p_actual, retry_safe = p_retry_safe, closed_at = now()
    where job_id = job.id;
  update public.generation_jobs set status = finished_status, output_version_id = p_output,
    progress = case when p_output is not null then 100 else progress end where id = job.id;
  update public.job_attempts set state = finished_status, finished_at = now() where job_id = job.id and attempt_no = 1;
  if p_output is not null then
    insert into public.project_assets(brand_id,project_id,asset_version_id,purpose)
      values(job.brand_id,job.project_id,p_output,'generated_scene') on conflict do nothing;
  end if;
  insert into public.job_events(brand_id,job_id,event_type,safe_details)
    values(job.brand_id,job.id,finished_status,jsonb_build_object('retrySafe',p_retry_safe));
end;
$$;

create function public.cfa_cancel_queued_scene(p_brand uuid, p_job uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  job public.generation_jobs%rowtype;
  reservation public.production_reservations%rowtype;
begin
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor
      and bm.role = 'manager' and wm.role in ('owner','manager','billing')
    for share of b,bm,wm
  ) then raise exception 'Paid production authority is required' using errcode = '42501'; end if;
  select * into job from public.generation_jobs where id = p_job and brand_id = p_brand for update;
  if not found then raise exception 'Job is unavailable' using errcode = 'P0002'; end if;
  select * into reservation from public.production_reservations where job_id = job.id for update;
  if not found then raise exception 'Job is unavailable' using errcode = 'P0002'; end if;
  if job.status = 'cancelled' then return; end if;
  if job.status <> 'queued' or reservation.closed_at is not null then
    raise exception 'Only queued jobs can be cancelled here' using errcode = '22023';
  end if;
  perform 1 from public.credit_accounts where id = reservation.account_id for update;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(reservation.account_id,'release',reservation.credits,-reservation.credits,'production:close:'||job.id,job.id::text);
  update public.production_reservations set actual_credits = 0, closed_at = now() where job_id = job.id;
  update public.generation_jobs set status = 'cancelled' where id = job.id;
  insert into public.job_events(brand_id,job_id,event_type) values(p_brand,job.id,'cancelled');
end;
$$;

revoke all on function public.cfa_cancel_queued_scene(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_cancel_queued_scene(uuid,uuid) to authenticated;

revoke all on function public.cfa_scene_offers(uuid), public.cfa_submit_scene(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.cfa_scene_offers(uuid), public.cfa_submit_scene(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid) to authenticated;
revoke all on function public.cfa_claim_scene(text),public.cfa_report_scene(uuid,text,integer),public.cfa_close_scene(uuid,numeric,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.cfa_claim_scene(text),public.cfa_report_scene(uuid,text,integer),public.cfa_close_scene(uuid,numeric,uuid,boolean)
  to service_role;

commit;
