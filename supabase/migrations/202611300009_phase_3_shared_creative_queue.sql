begin;

alter table public.production_reservations
  add column creative_draft_id uuid references public.studio_drafts(id),
  add column provider_settings jsonb;

-- A single reservation path serves both the existing reviewed scenes and creative jobs.
create function public.cfa_reserve_generation(
  p_brand uuid, p_project uuid, p_blueprint uuid, p_scene uuid, p_draft uuid, p_kind text,
  p_model uuid, p_provider text, p_model_version text, p_price uuid, p_credits numeric,
  p_account uuid, p_actor uuid, p_request text, p_retry uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare available numeric; job_key uuid;
begin
  perform 1 from public.credit_accounts where id=p_account for update;
  if not found then raise exception 'Credit account is unavailable' using errcode='P0002'; end if;
  select coalesce(sum(available_delta),0) into available from public.credit_ledger where account_id=p_account;
  if available < p_credits then raise exception 'Insufficient available credits' using errcode='P0001'; end if;
  insert into public.generation_jobs(brand_id,project_id,blueprint_version_id,scene_id,
    job_type,model_id,status,idempotency_key,approved_by,approved_at)
    values(p_brand,p_project,p_blueprint,p_scene,p_kind,p_model,'queued',p_request,p_actor,now())
    returning id into job_key;
  insert into public.production_reservations(job_id,account_id,pricing_id,provider,provider_model,credits,retry_of,creative_draft_id,provider_settings)
    select job_key,p_account,p_price,p_provider,p_model_version,p_credits,p_retry,p_draft,capabilities
    from public.provider_models where id=p_model;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(p_account,'reserve',-p_credits,p_credits,'production:reserve:'||job_key,job_key::text);
  insert into public.job_events(brand_id,job_id,event_type,safe_details)
    values(p_brand,job_key,'queued',jsonb_build_object('retryOf',p_retry));
  return job_key;
end;
$$;
revoke all on function public.cfa_reserve_generation(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text,uuid,numeric,uuid,uuid,text,uuid)
  from public,anon,authenticated,service_role;

create function public.cfa_creative_offers(p_brand uuid,p_studio text)
returns table(model_id uuid,provider text,model_key text,price_id uuid,credits numeric, voice text)
language sql stable security definer set search_path = '' as $$
  select m.id,m.provider,m.model_key,p.id,p.rate,m.capabilities->>'voice'
  from public.provider_models m join public.pricing_rates p on p.model_id=m.id
  where public.cfa_can_read_brand(p_brand) and m.enabled and m.verified_at <= now()
    and m.provider='replicate' and m.model_key ~ '^[0-9a-f]{64}$'
    and m.capabilities->>'worker_ready'='true'
    and ((p_studio='image' and m.capability='image_generate' and p.unit='credit_per_image'
        and m.capabilities->>'input_profile'='prompt')
      or (p_studio='audio' and m.capability='audio_narration' and p.unit='credit_per_narration'
        and m.capabilities->>'input_profile'='text'))
    and p.verified_at <= now() and p.valid_from <= now() and (p.valid_until is null or p.valid_until > now());
$$;
revoke all on function public.cfa_creative_offers(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.cfa_creative_offers(uuid,text) to authenticated;

create function public.cfa_submit_creative(p_brand uuid,p_project uuid,p_draft uuid,p_price uuid,p_expected_credits numeric,p_request uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); workspace_key uuid; account_key uuid; draft public.studio_drafts%rowtype;
  offer record; prior public.generation_jobs%rowtype;
begin
  select b.workspace_id into workspace_key from public.brands b
  join public.brand_members bm on bm.brand_id=b.id and bm.workspace_id=b.workspace_id
  join public.workspace_members wm on wm.workspace_id=b.workspace_id and wm.user_id=bm.user_id
  where b.id=p_brand and b.archived_at is null and bm.user_id=actor
    and bm.role='manager' and wm.role in ('owner','manager','billing')
  for share of b,bm,wm;
  if not found then raise exception 'Paid production authority required' using errcode='42501'; end if;
  if p_request is null or p_expected_credits is null
  then raise exception 'Explicit price approval required' using errcode='22023'; end if;

  select d.* into draft from public.studio_drafts d
    join public.projects p on p.brand_id=d.brand_id and p.id=d.project_id
    where d.id=p_draft and d.brand_id=p_brand and d.project_id=p_project and p.archived_at is null
      and d.studio in ('image','audio') for share of d,p;
  if not found then raise exception 'Saved creative version is unavailable' using errcode='P0002'; end if;

  select id into account_key from public.credit_accounts where workspace_id=workspace_key for update;
  if not found then raise exception 'Credit account is unavailable' using errcode='P0002'; end if;
  select * into prior from public.generation_jobs where idempotency_key='creative:'||p_request::text;
  if found then
    if prior.approved_by=actor and prior.brand_id=p_brand and prior.project_id=p_project and exists (
      select 1 from public.production_reservations r where r.job_id=prior.id
        and r.creative_draft_id=p_draft and r.pricing_id=p_price and r.credits=p_expected_credits
    ) then return prior.id; end if;
    raise exception 'Request ID is already in use' using errcode='23505';
  end if;

  if nullif(draft.configuration->>'referenceId','') is not null
  then raise exception 'Configured generation uses text input only' using errcode='22023'; end if;
  select * into offer from public.cfa_creative_offers(p_brand,draft.studio) supported where supported.price_id=p_price;
  if not found or offer.credits is distinct from p_expected_credits
  then raise exception 'Price or model availability changed' using errcode='22023'; end if;
  if draft.studio='audio' and not exists (
    select 1 from public.provider_models m
    where m.id=offer.model_id and m.capabilities->'languages' @> jsonb_build_array(draft.configuration->>'language')
  ) then raise exception 'The model has not been verified for this language' using errcode='22023'; end if;

  return public.cfa_reserve_generation(p_brand,p_project,null,null,p_draft,
    case when draft.studio='image' then 'image_generate' else 'audio_narration' end,
    offer.model_id,offer.provider,offer.model_key,p_price,offer.credits,account_key,actor,'creative:'||p_request::text,null);
end;
$$;
revoke all on function public.cfa_submit_creative(uuid,uuid,uuid,uuid,numeric,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_submit_creative(uuid,uuid,uuid,uuid,numeric,uuid) to authenticated;

create or replace function public.cfa_submit_scene(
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
  job_key := public.cfa_reserve_generation(p_brand,p_project,p_blueprint,p_scene,null,
    'scene_video',model_key,pinned_provider,pinned_model,p_price,price,account_key,actor,
    'scene:' || p_request::text,p_retry_of);
  return job_key;
end;
$$;

create or replace function public.cfa_claim_scene(p_provider text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.generation_jobs%rowtype;
  selected_scene public.blueprint_scenes%rowtype;
  selected_model public.provider_models%rowtype;
  creative public.studio_drafts%rowtype;
  pinned_settings jsonb;
begin
  select j.* into job from public.generation_jobs j
  join public.provider_models m on m.id = j.model_id
  join public.production_reservations r on r.job_id = j.id
  where j.status = 'queued' and j.job_type in ('scene_video','image_generate','audio_narration') and r.provider = p_provider
    and m.provider = r.provider and m.model_key = r.provider_model
    and m.enabled and m.verified_at <= now() and m.capabilities->>'worker_ready' = 'true'
    and r.closed_at is null
  order by j.created_at,j.id limit 1 for update of j skip locked;
  if not found then return null; end if;
  if job.job_type = 'scene_video' then
    select * into strict selected_scene from public.blueprint_scenes
      where blueprint_version_id = job.blueprint_version_id and scene_id = job.scene_id;
  else
    select d.* into strict creative from public.studio_drafts d
    join public.production_reservations r on r.creative_draft_id=d.id
    where r.job_id=job.id and d.brand_id=job.brand_id and d.project_id=job.project_id;
  end if;
  select * into strict selected_model from public.provider_models where id = job.model_id;
  select provider_settings into pinned_settings from public.production_reservations where job_id=job.id;
  update public.generation_jobs set status = 'processing' where id = job.id;
  insert into public.job_attempts(brand_id,job_id,attempt_no,state) values(job.brand_id,job.id,1,'claimed');
  insert into public.job_events(brand_id,job_id,event_type) values(job.brand_id,job.id,'claimed');
  return jsonb_build_object('id',job.id,'brandId',job.brand_id,'model',selected_model.model_key,
    'blueprintId',job.blueprint_version_id,'sceneId',job.scene_id,'durationMs',selected_scene.duration_ms,
    'direction',selected_scene.direction,'kind',job.job_type,
    'draft', creative.configuration, 'modelSettings', coalesce(pinned_settings, selected_model.capabilities));
end;
$$;

create or replace function public.cfa_close_scene(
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
      and (case job.job_type
        when 'scene_video' then v.mime_type = 'video/mp4'
        when 'image_generate' then v.mime_type in ('image/png','image/jpeg','image/webp')
        when 'audio_narration' then v.mime_type = 'audio/wav'
        else false end) and a.archived_at is null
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
      values(job.brand_id,job.project_id,p_output,case job.job_type when 'scene_video' then 'generated_scene' else job.job_type end) on conflict do nothing;
  end if;
  insert into public.job_events(brand_id,job_id,event_type,safe_details)
    values(job.brand_id,job.id,finished_status,jsonb_build_object('retrySafe',p_retry_safe));
end;
$$;


commit;
