begin;

create table public.studio_product_revisions (
 brand_id uuid not null references public.brands(id),
 id uuid not null default gen_random_uuid(),
 sku text not null check(sku ~ '^[A-Z0-9][A-Z0-9._-]{0,59}$'),
 revision integer not null check(revision>0),
 name text not null check(length(name) between 1 and 160),
 details jsonb not null,
 actor uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,id),
 unique(brand_id,sku,revision)
);

create table public.studio_transcript_revisions (
 brand_id uuid not null,
 id uuid not null default gen_random_uuid(),
 project_id uuid not null,
 master_id uuid not null,
 original_id uuid,
 language text not null check(language in ('en','te','hi','ta')),
 body text not null check(length(body) between 1 and 16000),
 actor uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,id),
 foreign key(brand_id,project_id) references public.projects(brand_id,id),
 foreign key(brand_id,master_id) references public.asset_versions(brand_id,id),
 foreign key(brand_id,original_id) references public.studio_transcript_revisions(brand_id,id)
);

create table public.studio_variant_plans (
 brand_id uuid not null,
 id uuid not null default gen_random_uuid(),
 project_id uuid not null,
 kind text not null check(kind in ('repurpose','dubbing','promotion')),
 title text not null check(length(title) between 1 and 160),
 product_id uuid,
 transcript_id uuid,
 plan jsonb not null,
 plan_hash text not null,
 request_id uuid not null,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,id),
 unique(brand_id,request_id),
 foreign key(brand_id,project_id) references public.projects(brand_id,id),
 foreign key(brand_id,product_id) references public.studio_product_revisions(brand_id,id),
 foreign key(brand_id,transcript_id) references public.studio_transcript_revisions(brand_id,id)
);

create table public.studio_variant_reviews (
 brand_id uuid not null,
 plan_id uuid not null,
 revision integer not null,
 decision text not null check(decision in ('approved','revoked')),
 reviewer uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,plan_id,revision),
 foreign key(brand_id,plan_id) references public.studio_variant_plans(brand_id,id)
);

create table public.studio_variant_timelines (
 brand_id uuid not null,
 timeline_id uuid not null,
 plan_id uuid not null,
 primary key(brand_id,timeline_id),
 foreign key(brand_id,timeline_id) references public.timeline_versions(brand_id,id),
 foreign key(brand_id,plan_id) references public.studio_variant_plans(brand_id,id)
);

create table public.studio_variant_exports (
 brand_id uuid not null,
 plan_id uuid not null,
 attempt integer not null check(attempt between 1 and 3),
 timeline_id uuid not null,
 export_id uuid not null unique,
 primary key(brand_id,plan_id,attempt),
 foreign key(brand_id,plan_id) references public.studio_variant_plans(brand_id,id),
 foreign key(brand_id,timeline_id) references public.timeline_versions(brand_id,id),
 foreign key(brand_id,export_id) references public.exports(brand_id,id)
);

do $$
declare target text;
begin
 foreach target in array array['studio_product_revisions','studio_transcript_revisions','studio_variant_plans','studio_variant_reviews','studio_variant_timelines','studio_variant_exports'] loop
  execute format('alter table public.%I enable row level security',target);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',target);
  execute format('grant select on public.%I to authenticated',target);
  execute format('create policy studio_read on public.%I for select to authenticated using ((select public.cfa_release_current_user_allowed()) and public.cfa_can_read_brand(brand_id))',target);
 end loop;
end;
$$;

create function public.cfa_studio_gate(p_brand uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.brands b join public.factory_production_policy p on p.workspace_id=b.workspace_id
   join public.release_controls c on c.environment='staging' where b.id=p_brand and b.archived_at is null and p.enabled);
$$;

create function public.cfa_product_import(p_brand uuid,p_items jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare item jsonb; sku_key text; version integer; imported integer:=0; current_details jsonb; current_name text; details jsonb;
begin
 if not public.cfa_factory_manager(p_brand,auth.uid()) then raise exception 'Product manager required' using errcode='42501'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or length(p_items::text)>65536 or jsonb_array_length(p_items) not between 1 and 25
 then raise exception 'Provide one to 25 products' using errcode='22023'; end if;
 if (select count(distinct upper(trim(value->>'sku'))) from jsonb_array_elements(p_items))<>jsonb_array_length(p_items)
 then raise exception 'Each import SKU must be unique' using errcode='22023'; end if;
 for item in select value from jsonb_array_elements(p_items) order by upper(trim(value->>'sku')) loop
  sku_key:=upper(trim(item->>'sku'));
  if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) field where field not in
   ('sku','name','type','description','category','currency','priceMinor','units','url','media','rights','expectedRevision'))
  then raise exception 'Unsupported or confidential product fields' using errcode='22023'; end if;
  if coalesce(sku_key,'') !~ '^[A-Z0-9][A-Z0-9._-]{0,59}$' or coalesce(length(trim(item->>'name')),0) not between 1 and 160
    or coalesce(item->>'type','') not in ('physical','digital') or coalesce(length(trim(item->>'description')),0) not between 1 and 3000
    or (item ? 'priceMinor' and (coalesce(item->>'priceMinor','') !~ '^[0-9]{1,9}$' or coalesce(item->>'currency','') not in ('USD','INR','EUR','GBP','CAD','AUD','JPY')))
    or (item ? 'units' and coalesce(item->>'units','') !~ '^[0-9]{1,7}$')
    or (item ? 'url' and (coalesce(item->>'url','') !~ '^https://[A-Za-z0-9.-]+(/[^s@]*)?$' or length(item->>'url')>1500 or strpos(item->>'url',chr(92))>0))
    or (item ? 'media' and (jsonb_typeof(item->'media') is distinct from 'array' or item->>'rights' is distinct from 'authorized'))
  then raise exception 'Invalid product fields or rights' using errcode='22023'; end if;
  if item ? 'media' and (jsonb_array_length(item->'media')>12 or exists(
    select 1 from jsonb_array_elements_text(item->'media') as media(version_id) where not exists(
       select 1 from public.asset_versions v join public.media_assets a on (a.brand_id,a.id)=(v.brand_id,v.asset_id)
       where v.brand_id=p_brand and v.id::text=media.version_id and v.verified_at is not null and a.archived_at is null
        and v.mime_type in ('image/png','image/jpeg','image/webp','video/mp4'))))
  then raise exception 'Product media must be verified within this brand' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_brand::text||':'||sku_key,92));
  select r.revision,r.name,r.details into version,current_name,current_details
    from public.studio_product_revisions r where r.brand_id=p_brand and r.sku=sku_key order by r.revision desc limit 1;
  details:=item-'sku'-'name'-'expectedRevision';
  if details=current_details and trim(item->>'name')=current_name then continue; end if;
  if (item->>'expectedRevision')::integer is distinct from coalesce(version,0)
  then raise exception 'Product revision changed. Refresh the import preview.' using errcode='40001'; end if;
  insert into public.studio_product_revisions(brand_id,sku,revision,name,details,actor)
   values(p_brand,sku_key,coalesce(version,0)+1,trim(item->>'name'),details,auth.uid());
  imported:=imported+1;
 end loop;
 return imported;
end;
$$;

create function public.cfa_studio_save_transcript(p_brand uuid,p_project uuid,p_master uuid,p_original uuid,p_language text,p_body text)
returns uuid language plpgsql security definer set search_path='' as $$
declare identifier uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Studio editor required' using errcode='42501'; end if;
 if not exists(select 1 from public.projects where brand_id=p_brand and id=p_project and archived_at is null)
   or not exists(select 1 from public.asset_versions v join public.media_assets a on (a.brand_id,a.id)=(v.brand_id,v.asset_id)
      where v.brand_id=p_brand and v.id=p_master and v.mime_type='video/mp4' and v.verified_at is not null and a.archived_at is null)
   or (p_original is not null and not exists(select 1 from public.studio_transcript_revisions t
     where t.brand_id=p_brand and t.id=p_original and t.project_id=p_project and t.master_id=p_master and t.original_id is null))
 then raise exception 'Verified project source and original transcript are required' using errcode='22023'; end if;
 insert into public.studio_transcript_revisions(brand_id,project_id,master_id,original_id,language,body,actor)
 values(p_brand,p_project,p_master,p_original,p_language,trim(p_body),auth.uid()) returning id into identifier;
 return identifier;
end;
$$;

create function public.cfa_studio_prepare_variant(p_brand uuid,p_project uuid,p_request uuid,p_kind text,p_title text,p_profile text,
 p_language text,p_duration integer,p_master uuid,p_narration uuid,p_slices jsonb,p_cues jsonb,p_product uuid,p_transcript uuid,
 p_script text,p_rights boolean,p_fit text default 'fit')
returns uuid language plpgsql security definer set search_path='' as $$
declare inputs jsonb; previous public.studio_variant_plans%rowtype; tracks jsonb:='[]'; cut jsonb; cue jsonb;
 offset_ms integer; length_ms integer; start_ms integer; cursor_ms integer:=0; asset uuid; ids uuid[]:='{}'; data jsonb; manifest jsonb; identifier uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Studio editor required' using errcode='42501'; end if;
 if p_request is null or p_rights is distinct from true or p_kind is null or p_kind not in ('repurpose','dubbing','promotion')
  or coalesce(p_profile,'') not in ('portrait-720','landscape-720','square-720') or coalesce(p_language,'') not in ('en','te','hi','ta')
  or coalesce(p_fit,'') not in ('fit','crop') or p_duration is null or p_duration not between 500 and 90000 or jsonb_typeof(p_slices) is distinct from 'array'
  or jsonb_typeof(p_cues) is distinct from 'array' or length(p_cues::text)>24000 or length(p_slices::text)>16000
  or jsonb_array_length(p_slices)>11 or jsonb_array_length(p_slices)+jsonb_array_length(p_cues)+(case when p_narration is null then 0 else 1 end)>23
  or coalesce(length(trim(p_script)),0)>16000
 then raise exception 'Invalid variant, limits, or rights confirmation' using errcode='22023'; end if;
 perform 1 from public.projects where brand_id=p_brand and id=p_project and archived_at is null for update;
 if not found then raise exception 'Active project required' using errcode='42501'; end if;
 if p_kind='dubbing' then
  if p_master is null or p_narration is null or jsonb_array_length(p_slices)<>0
    or not exists(select 1 from public.studio_transcript_revisions t where t.brand_id=p_brand and t.id=p_transcript
       and t.master_id=p_master and t.project_id=p_project and t.language=p_language and t.original_id is not null)
  then raise exception 'Dubbing requires a visual master, translated transcript revision and narration' using errcode='22023'; end if;
  ids:=array_append(ids,p_master);
 elsif p_master is not null or jsonb_array_length(p_slices)=0 or p_transcript is not null then
  raise exception 'Clip and promotion plans require individual scene inputs' using errcode='22023';
 end if;
 if (p_kind='promotion')<>(p_product is not null) or (p_kind='promotion' and
  (coalesce(length(trim(p_script)),0)=0 or not exists(select 1 from public.studio_product_revisions where brand_id=p_brand and id=p_product)))
 then raise exception 'Select an exact product revision and a marketing script' using errcode='22023'; end if;
 inputs:=jsonb_build_object('project',p_project,'kind',p_kind,'title',trim(p_title),'profile',p_profile,'language',p_language,
  'durationMs',p_duration,'fit',p_fit,'master',p_master,'narration',p_narration,'slices',p_slices,'cues',p_cues,'product',p_product,
  'transcript',p_transcript,'script',trim(p_script),'rights','affirmed');
 select * into previous from public.studio_variant_plans where brand_id=p_brand and request_id=p_request;
 if found then
   if previous.plan->'inputs'=inputs and previous.created_by=auth.uid() then return previous.id; end if;
   raise exception 'Variant request already used' using errcode='23505';
 end if;
 if exists(select 1 from public.studio_variant_plans where brand_id=p_brand and project_id=p_project and kind=p_kind
  and p_kind='repurpose' and plan->'inputs'->'slices'=p_slices and plan->'inputs'->>'profile'=p_profile
  and plan->'inputs'->>'language'=p_language and plan->'inputs'->>'fit'=p_fit and plan->'inputs'->'narration'=coalesce(to_jsonb(p_narration),'null'::jsonb))
 then raise exception 'The same clip and profile already exist' using errcode='23505'; end if;
 for cut in select value from jsonb_array_elements(p_slices) loop
  asset:=(cut->>'asset')::uuid;
  if asset is null or coalesce(cut->>'durationMs','') !~ '^[0-9]{1,5}$' or coalesce(cut->>'offsetMs','') !~ '^[0-9]{1,8}$'
    or not exists(select 1 from public.asset_versions v where v.brand_id=p_brand and v.id=asset and
      (v.mime_type='video/mp4' or (p_kind='promotion' and v.mime_type in ('image/png','image/jpeg','image/webp') and cut->>'offsetMs'='0')))
    or (p_kind='promotion' and not exists(select 1 from public.studio_product_revisions r
      where r.brand_id=p_brand and r.id=p_product and r.details->'media' ? asset::text))
  then raise exception 'Invalid clip or unassociated product media' using errcode='22023'; end if;
  offset_ms:=(cut->>'offsetMs')::integer; length_ms:=(cut->>'durationMs')::integer;
  if length_ms<500 or abs(round(length_ms*24/1000.0)*1000/24.0-length_ms)>1
    or abs(round(cursor_ms*24/1000.0)*1000/24.0-cursor_ms)>1
  then raise exception 'Scene duration must fit the 24 FPS grid' using errcode='22023'; end if;
  tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','video','assetVersionId',asset,
    'startMs',cursor_ms,'sourceMs',offset_ms,'durationMs',length_ms,'volume',100,'transition','cut'));
  cursor_ms:=cursor_ms+length_ms; ids:=array_append(ids,asset);
 end loop;
 if p_kind<>'dubbing' and cursor_ms<>p_duration then raise exception 'Scene duration total differs from variant target' using errcode='22023'; end if;
 if p_narration is not null then
  ids:=array_append(ids,p_narration);
  tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','dialogue','assetVersionId',p_narration,
   'startMs',0,'sourceMs',0,'durationMs',p_duration,'volume',100,'transition','cut'));
 end if;
 cursor_ms:=0;
 for cue in select value from jsonb_array_elements(p_cues) loop
  if coalesce(cue->>'startMs','') !~ '^[0-9]{1,5}$' or coalesce(cue->>'durationMs','') !~ '^[0-9]{1,5}$'
   or coalesce(length(trim(cue->>'text')),0) not between 1 and 1000 or strpos(cue->>'text','-->')>0
  then raise exception 'Invalid subtitle cue' using errcode='22023'; end if;
  start_ms:=(cue->>'startMs')::integer; length_ms:=(cue->>'durationMs')::integer;
  if start_ms<cursor_ms or length_ms<100 or start_ms+length_ms>p_duration then raise exception 'Subtitle cues overlap or exceed variant' using errcode='22023'; end if;
  tracks:=tracks||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'track','subtitles','text',trim(cue->>'text'),
   'startMs',start_ms,'sourceMs',0,'durationMs',length_ms,'volume',100,'transition','cut'));
  cursor_ms:=start_ms+length_ms;
 end loop;
 manifest:=public.cfa_factory_scene_assets(p_brand,ids);
 if (select count(*) from jsonb_object_keys(manifest))<>(select count(distinct id) from unnest(ids) id)
   or (p_narration is not null and manifest->p_narration::text->>'mime' is distinct from 'audio/wav')
   or (p_master is not null and manifest->p_master::text->>'mime' is distinct from 'video/mp4')
   or (select sum((v->>'bytes')::bigint) from jsonb_each(manifest) as entries(k,v))>67108864
 then raise exception 'Verified inputs or storage limits unavailable' using errcode='22023'; end if;
 data:=jsonb_build_object('inputs',inputs,'timeline',tracks,'sources',manifest);
 insert into public.studio_variant_plans(brand_id,project_id,kind,title,product_id,transcript_id,plan,plan_hash,request_id,created_by)
 values(p_brand,p_project,p_kind,trim(p_title),p_product,p_transcript,data,encode(sha256(convert_to(data::text,'UTF8')),'hex'),p_request,auth.uid())
 returning id into identifier;
 return identifier;
end;
$$;

create function public.cfa_studio_review_variant(p_brand uuid,p_plan uuid,p_hash text,p_decision text)
returns void language plpgsql security definer set search_path='' as $$
declare prior public.studio_variant_reviews%rowtype;
begin
 if not public.cfa_release_current_user_allowed() or not exists(select 1 from public.brand_members m
   join public.workspace_members w using(workspace_id,user_id) join auth.users u on u.id=m.user_id
   where m.brand_id=p_brand and m.user_id=auth.uid() and m.role in ('manager','reviewer')
    and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) for share of m,w)
 then raise exception 'Exact variant reviewer required' using errcode='42501'; end if;
 perform 1 from public.studio_variant_plans where brand_id=p_brand and id=p_plan and plan_hash=p_hash for update;
 if not found then raise exception 'Variant hash unavailable' using errcode='22023'; end if;
 select * into prior from public.studio_variant_reviews where brand_id=p_brand and plan_id=p_plan order by revision desc limit 1;
 if prior.decision=p_decision then return; end if;
 if p_decision is null or p_decision not in ('approved','revoked') or (p_decision='revoked' and prior.decision is distinct from 'approved')
 then raise exception 'Invalid review transition' using errcode='22023'; end if;
 insert into public.studio_variant_reviews values(p_brand,p_plan,coalesce(prior.revision,0)+1,p_decision,auth.uid(),now());
end;
$$;

create function public.cfa_studio_variant_approved(p_brand uuid,p_plan uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.cfa_studio_gate(p_brand) and exists(select 1 from public.studio_variant_reviews r
  join public.brand_members m on m.brand_id=r.brand_id and m.user_id=r.reviewer
  join public.workspace_members w using(workspace_id,user_id) join auth.users u on u.id=r.reviewer
  where r.brand_id=p_brand and r.plan_id=p_plan and r.decision='approved'
    and r.revision=(select max(revision) from public.studio_variant_reviews where brand_id=p_brand and plan_id=p_plan)
    and m.role in ('manager','reviewer') and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
    and public.cfa_release_user_allowed(r.reviewer));
$$;

create function public.cfa_studio_queue_variant(p_brand uuid,p_plan uuid,p_hash text,p_retry boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare record public.studio_variant_plans%rowtype; prior public.studio_variant_exports%rowtype;
 options jsonb; base uuid; timeline uuid; output uuid; state text;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Studio editor required' using errcode='42501'; end if;
 select * into record from public.studio_variant_plans where brand_id=p_brand and id=p_plan and plan_hash=p_hash for update;
 if not found or not public.cfa_studio_variant_approved(p_brand,p_plan)
 then raise exception 'Current staging approval of the exact variant required' using errcode='42501'; end if;
 options:=record.plan->'inputs';
 if public.cfa_factory_scene_assets(p_brand,array(select key::uuid from jsonb_object_keys(record.plan->'sources') key))
   is distinct from record.plan->'sources' then raise exception 'Verified source identity changed' using errcode='40001'; end if;
 select * into prior from public.studio_variant_exports where brand_id=p_brand and plan_id=p_plan order by attempt desc limit 1;
 if prior.attempt is not null then
   select status into state from public.exports where brand_id=p_brand and id=prior.export_id;
   if state<>'failed' or p_retry is distinct from true then return prior.export_id; end if;
   if prior.attempt>=3 then raise exception 'Studio retry limit reached' using errcode='23514'; end if;
   timeline:=prior.timeline_id;
 else
   perform 1 from public.projects where brand_id=p_brand and id=record.project_id and archived_at is null for update;
   if not found then raise exception 'Active project required' using errcode='42501'; end if;
   select id into base from public.timeline_versions where brand_id=p_brand and project_id=record.project_id order by version_no desc limit 1;
   timeline:=public.cfa_save_timeline(p_brand,record.project_id,base,options->>'language',(options->>'master')::uuid,record.plan->'timeline');
   insert into public.studio_variant_timelines values(p_brand,timeline,p_plan);
 end if;
 output:=public.cfa_request_profile_render(p_brand,record.project_id,timeline,options->>'profile',24);
 insert into public.studio_variant_exports values(p_brand,p_plan,coalesce(prior.attempt,0)+1,timeline,output);
 return output;
end;
$$;

create function public.cfa_studio_variant_export_allowed(p_export uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.studio_variant_exports s join public.render_plans p on p.export_id=s.export_id
   where s.export_id=p_export and (not public.cfa_studio_variant_approved(s.brand_id,s.plan_id)
     or not public.cfa_factory_can_edit(s.brand_id,(p.plan->>'requestedBy')::uuid)));
$$;

create table public.studio_campaign_marketing (
 brand_id uuid not null,
 plan_id uuid not null,
 carousel_id uuid,
 seo_id uuid not null,
 primary key(brand_id,plan_id),
 foreign key(brand_id,plan_id) references public.studio_variant_plans(brand_id,id),
 foreign key(brand_id,carousel_id) references public.studio_drafts(brand_id,id),
 foreign key(brand_id,seo_id) references public.seo_packages(brand_id,id)
);
alter table public.studio_campaign_marketing enable row level security;
revoke all on public.studio_campaign_marketing from public,anon,authenticated,service_role;

create function public.cfa_studio_status(p_brand uuid,p_kind text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_release_current_user_allowed() or not public.cfa_can_read_brand(p_brand)
 then raise exception 'Studio access required' using errcode='42501'; end if;
 return jsonb_build_object('enabled',public.cfa_studio_gate(p_brand),'variants',coalesce((
  select jsonb_agg(to_jsonb(row) order by row.created_at desc) from (
   select p.id,p.title,p.project_id,p.plan_hash,p.plan,p.created_at,r.decision,a.attempt,a.export_id,
    e.status,e.timeline_version_id,x.stage,mkt.carousel_id,mkt.seo_id,seo.content as seo,v.asset_id,v.id as version_id,v.checksum,v.size_bytes, final.id as final_approval_id,
    (select jsonb_object_agg(f.kind,jsonb_build_object('asset',m.asset_id,'version',m.id,'checksum',m.checksum))
     from public.factory_render_artifacts f join public.asset_versions m on (m.brand_id,m.id)=(f.brand_id,f.version_id)
     join public.media_assets ma on (ma.brand_id,ma.id)=(m.brand_id,m.asset_id)
     where (f.brand_id,f.export_id)=(e.brand_id,e.id) and ma.archived_at is null and m.verified_at is not null) as derivatives
   from public.studio_variant_plans p
   left join lateral (select decision from public.studio_variant_reviews where brand_id=p.brand_id and plan_id=p.id order by revision desc limit 1) r on true
   left join lateral (select export_id,attempt from public.studio_variant_exports where brand_id=p.brand_id and plan_id=p.id order by attempt desc limit 1) a on true
   left join public.exports e on (e.brand_id,e.id)=(p.brand_id,a.export_id)
   left join public.render_execution x on x.export_id=e.id
   left join public.studio_campaign_marketing mkt on (mkt.brand_id,mkt.plan_id)=(p.brand_id,p.id)
   left join public.seo_packages seo on (seo.brand_id,seo.id)=(mkt.brand_id,mkt.seo_id)
   left join public.asset_versions v on (v.brand_id,v.id)=(e.brand_id,e.output_version_id) and e.status='verified' and v.verified_at is not null
   left join lateral (
     select d.id from public.review_requests rr join public.review_decisions d on (d.brand_id,d.request_id)=(rr.brand_id,rr.id)
     where rr.brand_id=e.brand_id and rr.export_id=e.id and rr.output_version_id=v.id
       and rr.file_checksum=v.checksum and d.file_checksum=v.checksum and d.decision='approved'
       and e.settings=rr.reviewed_metadata->'exportSettings'
       and not exists(select 1 from public.review_decisions n where n.request_id=rr.id and n.decision='revoked')
       and not exists(select 1 from public.review_requests n where n.brand_id=rr.brand_id and n.predecessor_id=rr.id)
     order by d.created_at desc limit 1
   ) final on true
   where p.brand_id=p_brand and p.kind=p_kind order by p.created_at desc limit 60
  ) row),'[]'));
end;
$$;

revoke all on function public.cfa_studio_gate(uuid),public.cfa_product_import(uuid,jsonb),
 public.cfa_studio_save_transcript(uuid,uuid,uuid,uuid,text,text),
 public.cfa_studio_prepare_variant(uuid,uuid,uuid,text,text,text,text,integer,uuid,uuid,jsonb,jsonb,uuid,uuid,text,boolean,text),
 public.cfa_studio_review_variant(uuid,uuid,text,text),public.cfa_studio_variant_approved(uuid,uuid),
 public.cfa_studio_queue_variant(uuid,uuid,text,boolean),public.cfa_studio_variant_export_allowed(uuid),public.cfa_studio_status(uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_product_import(uuid,jsonb),public.cfa_studio_save_transcript(uuid,uuid,uuid,uuid,text,text),
 public.cfa_studio_prepare_variant(uuid,uuid,uuid,text,text,text,text,integer,uuid,uuid,jsonb,jsonb,uuid,uuid,text,boolean,text),
 public.cfa_studio_review_variant(uuid,uuid,text,text),public.cfa_studio_queue_variant(uuid,uuid,text,boolean),
 public.cfa_studio_status(uuid,text) to authenticated;

create or replace function public.cfa_request_profile_render_as(p_actor uuid,p_brand uuid,p_project uuid,p_timeline uuid,p_profile text,p_fps integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := p_actor;
  timeline public.timeline_versions%rowtype;
  export_key uuid;
  input_plan jsonb;
  source_ids uuid[];
  input_sources jsonb;
  output_width integer;
  scene_plan jsonb;
  studio_id uuid;
  studio_inputs jsonb;
  output_height integer;
  extended boolean:=p_profile='landscape-1080-5m';
  max_source bigint:=case when p_profile='landscape-1080-5m' then 67108864 else 8388608 end;
begin
  if coalesce(p_profile,'') not in ('landscape-720','portrait-720','square-720','landscape-1080','landscape-1080-5m')
    or coalesce(p_fps,0) not in (24,25,30) or (extended and p_fps<>24) then raise exception 'Unsupported profile' using errcode='22023'; end if;
  if not exists(select 1 from public.media_render_profiles where id=p_profile and enabled)
    then raise exception 'Profile is disabled' using errcode='22023'; end if;
  output_width:=case when extended then 1920 else case p_profile when 'landscape-1080' then 1920 when 'landscape-720' then 1280 else 720 end end;
  output_height:=case when extended then 1080 else case p_profile when 'landscape-1080' then 1080 when 'portrait-720' then 1280 else 720 end end;
  if not exists (
    select 1 from public.brands b
    join public.brand_members bm on bm.brand_id = b.id and bm.workspace_id = b.workspace_id
    join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = bm.user_id
    where b.id = p_brand and b.archived_at is null and bm.user_id = actor and bm.role in ('manager','creator')
    for share of b,bm,wm
  ) then raise exception 'Export authority is required' using errcode = '42501'; end if;
  if extended and not exists(select 1 from public.brands b join public.media_upload_policies p using(workspace_id) where b.id=p_brand)
    then raise exception 'Extended profile requires an approved workspace storage policy' using errcode='42501'; end if;
  select t.* into timeline from public.timeline_versions t
  join public.projects p on p.brand_id = t.brand_id and p.id = t.project_id
  where t.id = p_timeline and t.project_id = p_project and t.brand_id = p_brand
    and p.archived_at is null for share of t,p;
  if not found or timeline.language is null
    then raise exception 'Select a saved language timeline with a verified raw master' using errcode = '22023'; end if;
  select v.id,v.plan->'inputs' into studio_id,studio_inputs
    from public.studio_variant_timelines t join public.studio_variant_plans v on (v.brand_id,v.id)=(t.brand_id,t.plan_id)
    where t.brand_id=p_brand and t.timeline_id=p_timeline and v.project_id=p_project and v.plan->'timeline'=timeline.tracks
     and v.plan->'inputs'->>'profile'=p_profile and p_fps=24 and not extended;
  if studio_id is null and exists(select 1 from public.studio_variant_timelines where brand_id=p_brand and timeline_id=p_timeline)
  then raise exception 'Use the approved Studio profile for this timeline' using errcode='42501'; end if;
  if studio_id is not null and not public.cfa_studio_variant_approved(p_brand,studio_id)
  then raise exception 'Current Studio approval required' using errcode='42501'; end if;
  if timeline.raw_master_version_id is null then
    select f.plan into scene_plan from public.factory_scene_timelines m
     join public.factory_production_plans f on (f.brand_id,f.id)=(m.brand_id,m.plan_id)
     where m.brand_id=p_brand and m.timeline_id=p_timeline and f.project_id=p_project
       and f.plan->>'mode'='scenes' and f.plan->'timeline'=timeline.tracks
       and f.plan->>'profile'=p_profile and (f.plan->>'fps')::integer=p_fps and not extended;
    if scene_plan is null and studio_id is null then raise exception 'Verified raw master or approved Factory scene timeline required' using errcode='22023'; end if;
  end if;
  if jsonb_typeof(timeline.tracks) is distinct from 'array' then
    raise exception 'Invalid timeline version' using errcode = '22023';
  end if;
  if jsonb_array_length(timeline.tracks) > 24 then
    raise exception 'This renderer supports up to 24 clips' using errcode = '22023';
  end if;

  select array_agg(distinct id) into source_ids from (
    select timeline.raw_master_version_id as id where timeline.raw_master_version_id is not null
    union all
    select (clip->>'assetVersionId')::uuid from jsonb_array_elements(timeline.tracks) clip
      where nullif(clip->>'assetVersionId','') is not null
  ) ids;
  select jsonb_agg(jsonb_build_object('id',v.id,'checksum',v.checksum,'size',v.size_bytes,'mime',v.mime_type) order by v.id)
    into input_sources from public.asset_versions v join public.media_assets a on a.id=v.asset_id and a.brand_id=v.brand_id
    where v.id=any(source_ids) and v.brand_id=p_brand and v.verified_at is not null and a.archived_at is null
      and v.checksum ~ '^[0-9a-f]{64}$' and v.size_bytes between 1 and max_source
      and (v.size_bytes<=8388608 or v.metadata->>'verification'='decoded')
      and v.mime_type in ('video/mp4','audio/wav','image/png','image/jpeg','image/webp');
  if coalesce(jsonb_array_length(input_sources),0)<>cardinality(source_ids) or (extended and (select sum((src->>'size')::bigint) from jsonb_array_elements(input_sources) src)>268435456)
    or (scene_plan is null and studio_id is null and not exists (
    select 1 from public.asset_versions where id=timeline.raw_master_version_id and mime_type='video/mp4'
  )) then raise exception 'A verified source is unavailable' using errcode='22023'; end if;

  input_plan:=jsonb_build_object('schema',1,'brand',p_brand,'project',p_project,'timeline',p_timeline,
    'master',timeline.raw_master_version_id,'language',timeline.language,'clips',timeline.tracks,'sources',input_sources,
    'profile',p_profile,'fps',p_fps,'width',output_width,'height',output_height,'maxDurationMs',case when extended then 300000 else 90000 end,
    'maxOutputBytes',case when extended then 33554432 else 8388608 end,'requestedBy',actor);
  if scene_plan is not null and not exists(
    select 1 from public.factory_scene_timelines m join public.factory_production_plans f on (f.brand_id,f.id)=(m.brand_id,m.plan_id)
    where m.brand_id=p_brand and m.timeline_id=p_timeline and
      (select r.decision from public.factory_production_reviews r where r.brand_id=f.brand_id and r.plan_id=f.id order by revision desc limit 1)='approved'
      and exists(select 1 from public.brands b join public.factory_production_policy pr on pr.workspace_id=b.workspace_id
        join public.release_controls rel on rel.environment='staging' where b.id=p_brand and pr.enabled)
  ) then raise exception 'Current Factory approval required' using errcode='42501'; end if;
  if scene_plan is not null then
    input_plan:=input_plan||jsonb_build_object('sceneDurationMs',(scene_plan->>'durationMs')::integer);
  end if;
  if studio_id is not null then
    input_plan:=input_plan||jsonb_build_object('studioVariant',studio_id,'variantDurationMs',(studio_inputs->>'durationMs')::integer,'studioFit',studio_inputs->>'fit');
    if timeline.raw_master_version_id is null then
      input_plan:=input_plan||jsonb_build_object('sceneDurationMs',(studio_inputs->>'durationMs')::integer);
    end if;
  end if;
  insert into public.exports(brand_id,project_id,timeline_version_id,export_type,status,settings)
    values(p_brand,p_project,p_timeline,'timeline_mp4','queued',
      jsonb_build_object('requestedBy',actor,'language',timeline.language,'profile',p_profile,'fps',p_fps,'planHash',encode(sha256(convert_to(input_plan::text,'UTF8')),'hex')))
    on conflict (timeline_version_id,(settings->>'profile'),(settings->>'fps'))
      where export_type='timeline_mp4' and settings ? 'profile' and status in ('queued','processing','verified')
    do nothing returning id into export_key;
  if export_key is null then
    select id into strict export_key from public.exports where timeline_version_id=p_timeline and brand_id=p_brand
      and export_type='timeline_mp4' and settings->>'profile'=p_profile and settings->>'fps'=p_fps::text
      and status in ('queued','processing','verified');
  else
    insert into public.render_plans(export_id,brand_id,plan,plan_hash)
      values(export_key,p_brand,input_plan,encode(sha256(convert_to(input_plan::text,'UTF8')),'hex'));
    insert into public.render_execution(export_id) values(export_key);
  end if;
  return export_key;
end;
$$;
create or replace function public.cfa_profile_render_claim(p_profiles text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare selected uuid; token uuid:=gen_random_uuid();
begin
  select e.export_id into selected from public.render_execution e
   join public.render_plans p using(export_id) join public.exports x on x.id=e.export_id
   where e.attempts<3 and x.status in ('queued','processing') and p.plan->>'profile'=any(p_profiles) and exists(select 1 from public.media_render_profiles cfg where cfg.id=p.plan->>'profile' and cfg.enabled)
    and public.cfa_factory_render_allowed(e.export_id)
    and public.cfa_studio_variant_export_allowed(e.export_id)
    and (not (p.plan ? 'studioVariant') or exists(select 1 from public.studio_variant_exports s where s.export_id=e.export_id))
    and (not (p.plan ? 'sceneDurationMs') or p.plan ? 'studioVariant' or exists(select 1 from public.factory_production_attempts a where a.export_id=e.export_id))
    and (e.stage in ('queued','retryable') or (e.expires_at<now() and e.stage in ('preparing_sources','rendering','output_verified')))
   order by p.created_at,e.export_id for update of e skip locked limit 1;
  if selected is null then return null; end if;
  update public.render_execution set lease=token,expires_at=now()+interval '10 minutes',
    attempts=attempts+1,stage='preparing_sources',updated_at=now() where export_id=selected;
  update public.exports set status='processing' where id=selected;
  return (select jsonb_build_object('exportId',selected,'lease',token,'plan',plan,'planHash',plan_hash,
    'canonicalPlan',plan::text,'factoryDurationMs',
    coalesce(plan->'variantDurationMs',(select f.plan->'durationMs' from public.factory_production_attempts a join public.factory_production_plans f
      on (f.brand_id,f.id)=(a.brand_id,a.plan_id) where a.export_id=selected))) from public.render_plans where export_id=selected);
end;
$$;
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
    and public.cfa_factory_render_allowed(e.id) and public.cfa_studio_variant_export_allowed(e.id)
    and e.status='verified' and e.verified_at is not null and e.export_type<>'review_asset'
    and e.settings=r.reviewed_metadata->'exportSettings' and p.archived_at is null and a.archived_at is null
    and v.id=r.output_version_id and v.checksum=r.file_checksum and v.checksum=d.file_checksum
    and v.verified_at is not null and v.mime_type='video/mp4' and v.size_bytes between 1 and coalesce((select max_upload_bytes from public.publishing_provider_config where platform='youtube'),8388608)
    and (v.size_bytes<=8388608 or (v.metadata->>'verification'='decoded' and r.reviewed_metadata#>>'{submitted,youtube,privacy}'='private'
      and public.cfa_test_subscription_entitled((select workspace_id from public.brands where id=e.brand_id),'extendedYouTubeTestUpload')))
    and public.cfa_valid_youtube_metadata(r.reviewed_metadata#>'{submitted,youtube}');
$$;

create or replace function public.cfa_request_timeline_render(p_brand uuid, p_project uuid, p_timeline uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  timeline public.timeline_versions%rowtype;
  export_key uuid;
begin
  if exists(select 1 from public.studio_variant_timelines where brand_id=p_brand and timeline_id=p_timeline)
  then raise exception 'Use the approved Studio variant render' using errcode='42501'; end if;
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
    on conflict (timeline_version_id) where export_type = 'timeline_mp4' and not (settings ? 'profile') and status in ('queued','processing','verified')
    do nothing returning id into export_key;
  if export_key is null then
    select id into strict export_key from public.exports
      where timeline_version_id = p_timeline and brand_id = p_brand and project_id = p_project
        and export_type = 'timeline_mp4' and not (settings ? 'profile') and status in ('queued','processing','verified');
  end if;
  return export_key;
end;
$$;

create table public.studio_campaign_workflows (
 brand_id uuid not null,
 plan_id uuid not null,
 workflow_id uuid not null unique,
 primary key(brand_id,plan_id),
 foreign key(brand_id,plan_id) references public.studio_variant_plans(brand_id,id),
 foreign key(brand_id,workflow_id) references public.workflow_runs(brand_id,id)
);
alter table public.studio_campaign_workflows enable row level security;
revoke all on public.studio_campaign_workflows from public,anon,authenticated,service_role;

create function public.cfa_studio_prepare_campaign(p_brand uuid,p_plan uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare p public.studio_variant_plans%rowtype; result uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Campaign editor required' using errcode='42501'; end if;
 select * into p from public.studio_variant_plans where brand_id=p_brand and id=p_plan and kind='promotion' for update;
 if not found then raise exception 'Exact campaign plan required' using errcode='42501'; end if;
 select workflow_id into result from public.studio_campaign_workflows where brand_id=p_brand and plan_id=p_plan;
 if found then return result; end if;
 result:=public.cfa_agent_build(p_brand,p.project_id,gen_random_uuid(),'short',
  'Review the campaign for '||p.title||'. Preserve reviewed product claims and existing authorization for production.',0);
 insert into public.studio_campaign_workflows values(p_brand,p_plan,result);
 return result;
end;
$$;
revoke all on function public.cfa_studio_prepare_campaign(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_studio_prepare_campaign(uuid,uuid) to authenticated;

create function public.cfa_studio_prepare_marketing(p_brand uuid,p_plan uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare campaign public.studio_variant_plans%rowtype; product public.studio_product_revisions%rowtype;
 prepared public.studio_campaign_marketing%rowtype; slides jsonb; prior uuid; brand_version uuid; research uuid; seo uuid; carousel uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Campaign editor required' using errcode='42501'; end if;
 select * into campaign from public.studio_variant_plans where brand_id=p_brand and id=p_plan and kind='promotion' for update;
 if not found then raise exception 'Campaign unavailable' using errcode='42501'; end if;
 select * into prepared from public.studio_campaign_marketing where brand_id=p_brand and plan_id=p_plan;
 if found then return jsonb_build_object('carousel',prepared.carousel_id,'seo',prepared.seo_id); end if;
 select * into strict product from public.studio_product_revisions where brand_id=p_brand and id=campaign.product_id;
 perform 1 from public.projects where brand_id=p_brand and id=campaign.project_id and archived_at is null for update;
 if not found then raise exception 'Campaign project unavailable' using errcode='42501'; end if;
 research:=public.cfa_save_research(p_brand,campaign.project_id,null,gen_random_uuid(),campaign.title,
   campaign.plan->'inputs'->>'language','{}',
   case when product.details ? 'url' then jsonb_build_array(jsonb_build_object(
     'url',product.details->>'url','title',product.name,'snippet','','retrievedAt','')) else '[]'::jsonb end,
   jsonb_build_object('title',campaign.title,'description',product.details->>'description'));
 select id into strict seo from public.seo_packages where brand_id=p_brand and research_brief_id=research;
 select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'headline',product.name,
   'body',left(product.details->>'description',800),'imageId',v.id) order by media.position) into slides
 from jsonb_array_elements_text(coalesce(product.details->'media','[]')) with ordinality media(version_id,position)
 join public.asset_versions v on v.brand_id=p_brand and v.id::text=media.version_id
 where v.mime_type in ('image/png','image/jpeg','image/webp') and public.cfa_verified_creative_asset(p_brand,v.id,'image');
 if slides is not null then
   select id into prior from public.studio_drafts where brand_id=p_brand and project_id=campaign.project_id and studio='carousel'
    order by version_no desc limit 1;
   select id into brand_version from public.brand_versions where brand_id=p_brand order by version_no desc limit 1;
   carousel:=public.cfa_save_creative_draft(p_brand,campaign.project_id,'carousel',prior,
    jsonb_build_object('title',campaign.title,'preset','square','slides',slides),brand_version);
 end if;
 insert into public.studio_campaign_marketing values(p_brand,p_plan,carousel,seo);
 return jsonb_build_object('carousel',carousel,'seo',seo);
end;
$$;
revoke all on function public.cfa_studio_prepare_marketing(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_studio_prepare_marketing(uuid,uuid) to authenticated;
commit;
