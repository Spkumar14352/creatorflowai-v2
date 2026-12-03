begin;

-- Explicit workspace opt-in. No seed and no changes to existing render lanes.
create table public.factory_production_policy (
 workspace_id uuid primary key references public.workspaces(id),
 enabled boolean not null default false
);
create table public.factory_production_plans (
 brand_id uuid not null,
 id uuid not null default gen_random_uuid(),
 episode_id uuid not null,
 project_id uuid not null,
 revision integer not null check(revision>0),
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 plan jsonb not null,
 plan_hash text not null check(plan_hash ~ '^[0-9a-f]{64}$'),
 primary key(brand_id,id),
 unique(brand_id,episode_id,revision),
 foreign key(brand_id,episode_id) references public.factory_episodes(brand_id,id),
 foreign key(brand_id,project_id) references public.projects(brand_id,id)
);
create table public.factory_production_reviews (
 brand_id uuid not null,
 plan_id uuid not null,
 revision integer not null,
 decision text not null check(decision in ('approved','revoked')),
 reviewer uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,plan_id,revision),
 foreign key(brand_id,plan_id) references public.factory_production_plans(brand_id,id)
);
create table public.factory_production_attempts (
 brand_id uuid not null,
 plan_id uuid not null,
 attempt integer not null check(attempt between 1 and 3),
 timeline_id uuid not null,
 export_id uuid not null,
 created_at timestamptz not null default now(),
 primary key(brand_id,plan_id,attempt),
 unique(export_id),
 foreign key(brand_id,plan_id) references public.factory_production_plans(brand_id,id),
 foreign key(brand_id,timeline_id) references public.timeline_versions(brand_id,id),
 foreign key(brand_id,export_id) references public.exports(brand_id,id)
);
alter table public.factory_production_policy enable row level security;
revoke all on public.factory_production_policy from public,anon,authenticated,service_role;

do $$
declare relation text;
begin
 foreach relation in array array['factory_production_plans','factory_production_reviews','factory_production_attempts'] loop
   execute format('alter table public.%I enable row level security',relation);
   execute format('revoke all on public.%I from public,anon,authenticated,service_role',relation);
   execute format('grant select on public.%I to authenticated',relation);
   execute format('create policy read_production on public.%I for select to authenticated using ((select public.cfa_release_current_user_allowed()) and public.cfa_can_read_brand(brand_id))',relation);
 end loop;
end;
$$;

create function public.cfa_factory_production_assets(p_brand uuid,p_master uuid,p_narration uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_object_agg(v.id::text,jsonb_build_object('checksum',v.checksum,'bytes',v.size_bytes,'mime',v.mime_type))
 from public.asset_versions v join public.media_assets a on (a.brand_id,a.id)=(v.brand_id,v.asset_id)
 where v.brand_id=p_brand and a.archived_at is null and v.verified_at is not null
   and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes between 1 and 8388608
   and ((v.id=p_master and v.mime_type='video/mp4') or (v.id=p_narration and v.mime_type='audio/wav'));
$$;

create function public.cfa_factory_prepare_production(p_brand uuid,p_episode uuid,p_storyboard uuid,
 p_master uuid,p_narration uuid,p_script text,p_profile text)
returns uuid language plpgsql security definer set search_path='' as $$
declare episode public.factory_episodes%rowtype; board public.blueprint_versions%rowtype;
 series public.factory_series_versions%rowtype; scene record; position_ms integer:=0; next_revision integer;
 manifest jsonb; tracks jsonb:='[]'; document jsonb; item uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Production write access required' using errcode='42501'; end if;
 if p_profile is null or p_profile not in ('portrait-720','landscape-720','square-720') or
   coalesce(length(trim(p_script)),0) not between 1 and 12000
 then raise exception 'Supported profile and a saved script are required' using errcode='22023'; end if;
 select * into episode from public.factory_episodes where brand_id=p_brand and id=p_episode for update;
 if not found then raise exception 'Episode unavailable' using errcode='42501'; end if;
 perform 1 from public.projects where brand_id=p_brand and id=episode.project_id and archived_at is null for update;
 if not found then raise exception 'Active project required' using errcode='42501'; end if;
 select * into board from public.blueprint_versions where brand_id=p_brand and project_id=episode.project_id and id=p_storyboard and reviewed_at is not null;
 if not found then raise exception 'An exact reviewed storyboard is required' using errcode='22023'; end if;
 select * into strict series from public.factory_series_versions where (brand_id,series_id,revision)=(p_brand,episode.series_id,episode.series_revision);
 manifest:=public.cfa_factory_production_assets(p_brand,p_master,p_narration);
 if not coalesce(manifest ? p_master::text and manifest ? p_narration::text,false)
 then raise exception 'Verified MP4 master and WAV narration are required' using errcode='22023'; end if;
 for scene in select duration_ms,direction from public.blueprint_scenes
   where brand_id=p_brand and project_id=episode.project_id and blueprint_version_id=board.id order by position
 loop
   if coalesce(length(trim(scene.direction->>'narration')),0) not between 1 and 1000 or strpos(scene.direction->>'narration','-->')>0 then
     raise exception 'Each approved scene needs subtitle text' using errcode='22023';
   end if;
   tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','subtitles',
     'startMs',position_ms,'sourceMs',0,'durationMs',scene.duration_ms,'volume',100,'transition','cut',
     'text',trim(scene.direction->>'narration')));
   position_ms:=position_ms+scene.duration_ms;
 end loop;
 if position_ms<>episode.target_seconds*1000 or position_ms>90000 or jsonb_array_length(tracks)>23 then
   raise exception 'Storyboard must match the short episode target and fit the render profile' using errcode='22023';
 end if;
 tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','dialogue',
   'assetVersionId',p_narration,'startMs',0,'sourceMs',0,'durationMs',position_ms,'volume',100,'transition','cut'));
 document:=jsonb_build_object('episode',episode.id,'topic',episode.topic_id,'project',episode.project_id,'seriesRevision',episode.series_revision,
   'workflow',episode.workflow_id,'research',episode.research_id,'storyboard',board.id,'storyboardHash',board.content_hash,
   'script',trim(p_script),'master',p_master,'narration',p_narration,'sources',manifest,'timeline',tracks,'durationMs',position_ms,
   'language',case when series.language='other' then 'und' else series.language end,'profile',p_profile,'fps',24,'creditBudget',0);
 select coalesce(max(revision),0)+1 into next_revision from public.factory_production_plans where brand_id=p_brand and episode_id=p_episode;
 insert into public.factory_production_plans(brand_id,episode_id,project_id,revision,created_by,plan,plan_hash)
 values(p_brand,p_episode,episode.project_id,next_revision,auth.uid(),document,encode(sha256(convert_to(document::text,'UTF8')),'hex'))
 returning id into item;
 return item;
end;
$$;

create function public.cfa_factory_review_production(p_brand uuid,p_plan uuid,p_hash text,p_decision text)
returns void language plpgsql security definer set search_path='' as $$
declare saved public.factory_production_plans%rowtype; next_revision integer; previous text;
begin
 if not public.cfa_release_user_allowed(auth.uid()) or not exists(
    select 1 from public.brand_members m join public.workspace_members w using(workspace_id,user_id)
    join public.brands b on b.id=m.brand_id join auth.users u on u.id=m.user_id
    where m.brand_id=p_brand and m.user_id=auth.uid() and m.role in ('manager','reviewer')
    and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) and b.archived_at is null
    for share of m,w,b)
 then raise exception 'Production review access required' using errcode='42501'; end if;
 select * into saved from public.factory_production_plans where brand_id=p_brand and id=p_plan for update;
 if not found or saved.plan_hash is distinct from p_hash then raise exception 'Plan revision unavailable' using errcode='22023'; end if;
 select revision,decision into next_revision,previous from public.factory_production_reviews
   where brand_id=p_brand and plan_id=p_plan order by revision desc limit 1;
 if previous=p_decision then return; end if;
 if p_decision is null or p_decision not in ('approved','revoked') or (p_decision='revoked' and previous is distinct from 'approved')
 then raise exception 'Invalid checkpoint transition' using errcode='22023'; end if;
 insert into public.factory_production_reviews(brand_id,plan_id,revision,decision,reviewer)
 values(p_brand,p_plan,coalesce(next_revision,0)+1,p_decision,auth.uid());
end;
$$;

create function public.cfa_factory_queue_production(p_brand uuid,p_plan uuid,p_hash text,p_retry boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved public.factory_production_plans%rowtype; prior public.factory_production_attempts%rowtype;
 doc jsonb; base uuid; timeline uuid; output uuid; status text; actual_sources jsonb; reviewer uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Production write access required' using errcode='42501'; end if;
 if not exists(select 1 from public.brands b join public.factory_production_policy p on p.workspace_id=b.workspace_id
   join public.release_controls r on r.environment='staging' where b.id=p_brand and p.enabled)
 then raise exception 'Production orchestration requires staging workspace approval' using errcode='42501'; end if;
 select * into saved from public.factory_production_plans where brand_id=p_brand and id=p_plan for update;
 if not found or saved.plan_hash is distinct from p_hash then raise exception 'Plan revision unavailable' using errcode='22023'; end if;
 doc:=saved.plan;
 select r.reviewer into reviewer from public.factory_production_reviews r where r.brand_id=p_brand and r.plan_id=p_plan
  and r.decision='approved' and r.revision=(select max(revision) from public.factory_production_reviews where brand_id=p_brand and plan_id=p_plan);
 if reviewer is null or not public.cfa_release_user_allowed(reviewer) or not exists(
   select 1 from public.brand_members m join public.workspace_members w using(workspace_id,user_id) join auth.users u on u.id=m.user_id
    where m.brand_id=p_brand and m.user_id=reviewer and m.role in ('manager','reviewer')
      and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) for share of m,w)
 then raise exception 'Current exact plan approval required' using errcode='42501'; end if;
 perform 1 from public.projects where brand_id=p_brand and id=saved.project_id and archived_at is null for update;
 if not found then raise exception 'Active project required' using errcode='42501'; end if;
 if exists(select 1 from public.factory_production_plans where brand_id=p_brand and episode_id=saved.episode_id and revision>saved.revision)
 then raise exception 'A newer production plan exists' using errcode='40001'; end if;
 if (select content_hash from public.blueprint_versions where brand_id=p_brand and project_id=saved.project_id
     and id=(doc->>'storyboard')::uuid and reviewed_at is not null) is distinct from doc->>'storyboardHash'
   or (select id from public.blueprint_versions where brand_id=p_brand and project_id=saved.project_id
       order by version_no desc limit 1) is distinct from (doc->>'storyboard')::uuid
 then raise exception 'Storyboard changed. Prepare and review a new plan.' using errcode='40001'; end if;
 actual_sources:=public.cfa_factory_production_assets(p_brand,(doc->>'master')::uuid,(doc->>'narration')::uuid);
 if actual_sources is distinct from doc->'sources' then raise exception 'Verified sources changed' using errcode='40001'; end if;
 select * into prior from public.factory_production_attempts where brand_id=p_brand and plan_id=p_plan order by attempt desc limit 1;
 if prior.attempt is not null then
   select e.status into status from public.exports e where e.brand_id=p_brand and e.id=prior.export_id;
   if status in ('queued','processing','verified') or p_retry is distinct from true then return prior.export_id; end if;
   if prior.attempt>=3 then raise exception 'Render retry limit reached' using errcode='23514'; end if;
   timeline:=prior.timeline_id;
 else
   select id into base from public.timeline_versions where brand_id=p_brand and project_id=saved.project_id order by version_no desc limit 1;
   timeline:=public.cfa_save_timeline(p_brand,saved.project_id,base,doc->>'language',(doc->>'master')::uuid,doc->'timeline');
 end if;
 output:=public.cfa_request_profile_render(p_brand,saved.project_id,timeline,doc->>'profile',(doc->>'fps')::integer);
 insert into public.factory_production_attempts(brand_id,plan_id,attempt,timeline_id,export_id)
 values(p_brand,p_plan,coalesce(prior.attempt,0)+1,timeline,output);
 return output;
end;
$$;

revoke all on function public.cfa_factory_production_assets(uuid,uuid,uuid),
 public.cfa_factory_prepare_production(uuid,uuid,uuid,uuid,uuid,text,text),
 public.cfa_factory_review_production(uuid,uuid,text,text),public.cfa_factory_queue_production(uuid,uuid,text,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_prepare_production(uuid,uuid,uuid,uuid,uuid,text,text),
 public.cfa_factory_review_production(uuid,uuid,text,text),public.cfa_factory_queue_production(uuid,uuid,text,boolean)
 to authenticated;
-- Ordinary renders retain the original claim path. Factory claims recheck approval and eligibility.
create function public.cfa_factory_render_allowed(p_export uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
   select exists(select 1 from public.brands b join public.factory_production_policy p on b.workspace_id=p.workspace_id
     join public.release_controls r on r.environment='staging' where b.id=f.brand_id and b.archived_at is null and p.enabled)
   and public.cfa_factory_can_edit(f.brand_id,(rp.plan->>'requestedBy')::uuid)
   and not exists(select 1 from public.factory_production_plans newer where newer.brand_id=f.brand_id
     and newer.episode_id=f.episode_id and newer.revision>f.revision)
   and exists(select 1 from public.projects p where p.brand_id=f.brand_id and p.id=f.project_id and p.archived_at is null)
   and (select id from public.blueprint_versions where brand_id=f.brand_id and project_id=f.project_id
      order by version_no desc limit 1)=(f.plan->>'storyboard')::uuid
   and exists(select 1 from public.factory_production_reviews r join public.brand_members m
      on m.brand_id=r.brand_id and m.user_id=r.reviewer join public.workspace_members w using(workspace_id,user_id)
      join auth.users u on u.id=r.reviewer
      where (r.brand_id,r.plan_id)=(f.brand_id,f.id) and r.decision='approved'
      and r.revision=(select max(z.revision) from public.factory_production_reviews z where (z.brand_id,z.plan_id)=(f.brand_id,f.id))
      and m.role in ('manager','reviewer') and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
      and public.cfa_release_user_allowed(r.reviewer))
   from public.factory_production_attempts a join public.factory_production_plans f on (f.brand_id,f.id)=(a.brand_id,a.plan_id)
   join public.render_plans rp on rp.export_id=a.export_id where a.export_id=p_export
 ), not exists(select 1 from public.factory_production_attempts where export_id=p_export));
$$;
revoke all on function public.cfa_factory_render_allowed(uuid) from public,anon,authenticated,service_role;

create or replace function public.cfa_profile_render_claim(p_profiles text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid; token uuid:=gen_random_uuid();
begin
  select e.export_id into selected from public.render_execution e
   join public.render_plans p using(export_id) join public.exports x on x.id=e.export_id
   where e.attempts<3 and x.status in ('queued','processing') and p.plan->>'profile'=any(p_profiles) and exists(select 1 from public.media_render_profiles cfg where cfg.id=p.plan->>'profile' and cfg.enabled)
    and public.cfa_factory_render_allowed(e.export_id)
    and (e.stage in ('queued','retryable') or (e.expires_at<now() and e.stage in ('preparing_sources','rendering','output_verified')))
   order by p.created_at,e.export_id for update of e skip locked limit 1;
  if selected is null then return null; end if;
  update public.render_execution set lease=token,expires_at=now()+interval '10 minutes',
    attempts=attempts+1,stage='preparing_sources',updated_at=now() where export_id=selected;
  update public.exports set status='processing' where id=selected;
  return (select jsonb_build_object('exportId',selected,'lease',token,'plan',plan,'planHash',plan_hash,
    'canonicalPlan',plan::text,'factoryDurationMs',
    (select f.plan->'durationMs' from public.factory_production_attempts a join public.factory_production_plans f
      on (f.brand_id,f.id)=(a.brand_id,a.plan_id) where a.export_id=selected)) from public.render_plans where export_id=selected);
end;
$$;

create function public.cfa_factory_production_status(p_brand uuid,p_episode uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_release_current_user_allowed() or not public.cfa_can_read_brand(p_brand)
 then raise exception 'Production access required' using errcode='42501'; end if;
 return jsonb_build_object('enabled',exists(select 1 from public.brands b join public.factory_production_policy p
   on p.workspace_id=b.workspace_id join public.release_controls r on r.environment='staging' where b.id=p_brand and p.enabled),
 'plans',coalesce((select jsonb_agg(to_jsonb(row) order by row.revision desc) from (
   select f.id,f.revision,f.plan_hash,f.plan, r.decision, a.attempt, a.timeline_id, a.export_id,
    x.status, e.stage, v.asset_id, v.id as version_id, v.checksum, v.size_bytes,
    d.id as final_approval_id
   from public.factory_production_plans f
   left join lateral (select decision from public.factory_production_reviews
     where brand_id=f.brand_id and plan_id=f.id order by revision desc limit 1) r on true
   left join lateral (select attempt,timeline_id,export_id from public.factory_production_attempts
     where brand_id=f.brand_id and plan_id=f.id order by attempt desc limit 1) a on true
   left join public.exports x on (x.brand_id,x.id)=(f.brand_id,a.export_id)
   left join public.render_execution e on e.export_id=a.export_id
   left join public.asset_versions v on (v.brand_id,v.id)=(x.brand_id,x.output_version_id) and v.verified_at is not null and x.status='verified'
   left join lateral (select d.id from public.review_decisions d join public.review_requests rr
     on (rr.brand_id,rr.id,rr.export_id)=(d.brand_id,d.request_id,d.export_id)
     where d.brand_id=f.brand_id and d.export_id=x.id and d.decision='approved'
       and rr.output_version_id=v.id and d.file_checksum=v.checksum and rr.file_checksum=v.checksum
       and x.settings=rr.reviewed_metadata->'exportSettings'
       and not exists(select 1 from public.review_decisions newer where newer.request_id=d.request_id and newer.decision='revoked')
       and not exists(select 1 from public.review_requests newer where newer.brand_id=d.brand_id and newer.predecessor_id=d.request_id)
     order by d.created_at desc limit 1) d on true
   where f.brand_id=p_brand and f.episode_id=p_episode order by f.revision desc limit 20
 ) row),'[]'::jsonb));
end;
$$;
revoke all on function public.cfa_factory_production_status(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_production_status(uuid,uuid) to authenticated;
create or replace function public.cfa_publishing_export(p_brand uuid,p_approval uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('exportId',e.id,'projectId',e.project_id,'versionId',v.id,'assetId',v.asset_id,
    'path',v.storage_path,'checksum',v.checksum,'size',v.size_bytes,'settings',r.reviewed_metadata#>'{submitted,youtube}')
  from public.review_decisions d join public.review_requests r on r.brand_id=d.brand_id and r.id=d.request_id and r.export_id=d.export_id
  join public.exports e on e.id=r.export_id and e.brand_id=r.brand_id
  join public.projects p on p.id=e.project_id and p.brand_id=e.brand_id
  join public.asset_versions v on v.id=e.output_version_id and v.brand_id=e.brand_id
  join public.media_assets a on a.id=v.asset_id and a.brand_id=v.brand_id
  where d.id=p_approval and d.brand_id=p_brand and d.decision='approved' and d.reviewer_id is not null
    and not exists(select 1 from public.review_decisions newer where newer.request_id=r.id and newer.decision='revoked')
    and not exists(select 1 from public.review_requests successor where successor.brand_id=p_brand and
      (successor.predecessor_id=r.id or (successor.export_id=e.id and successor.created_at>r.created_at
        and successor.reviewed_metadata->'submitted' is distinct from r.reviewed_metadata->'submitted')))
    and public.cfa_factory_render_allowed(e.id)
    and e.status='verified' and e.verified_at is not null and e.export_type<>'review_asset'
    and e.settings=r.reviewed_metadata->'exportSettings' and p.archived_at is null and a.archived_at is null
    and v.id=r.output_version_id and v.checksum=r.file_checksum and v.checksum=d.file_checksum
    and v.verified_at is not null and v.mime_type='video/mp4' and v.size_bytes between 1 and coalesce((select max_upload_bytes from public.publishing_provider_config where platform='youtube'),8388608)
    and (v.size_bytes<=8388608 or (v.metadata->>'verification'='decoded' and r.reviewed_metadata#>>'{submitted,youtube,privacy}'='private'
      and public.cfa_test_subscription_entitled((select workspace_id from public.brands where id=e.brand_id),'extendedYouTubeTestUpload')))
    and public.cfa_valid_youtube_metadata(r.reviewed_metadata#>'{submitted,youtube}');
$$;
commit;
