-- Incremental Batch 4A. Requires the original Phase 4 tables and Batch B role helper.
begin;

alter table public.research_briefs
  add column series_id uuid,
  add column version_no integer not null default 1 check (version_no > 0);
create unique index research_brief_revision_idx
  on public.research_briefs(brand_id,series_id,version_no) where series_id is not null;
alter table public.research_sources add column position integer not null default 0 check (position >= 0);
create index research_sources_brief_position_idx on public.research_sources(brand_id,brief_id,position);
alter table public.seo_packages add column research_brief_id uuid;
alter table public.seo_packages add constraint seo_package_research_fk
  foreign key(brand_id,research_brief_id) references public.research_briefs(brand_id,id);

create function public.cfa_save_research(
  p_brand uuid,p_project uuid,p_base uuid,p_request uuid,p_topic text,p_language text,
  p_notes jsonb,p_sources jsonb,p_seo jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  previous public.research_briefs%rowtype;
  repeated public.research_briefs%rowtype;
  series_key uuid;
  item jsonb;
  saved_ordinal integer := 0;
  observation timestamptz;
  seo_version integer;
begin
  if public.cfa_creative_writer(p_brand,false) is null
  then raise exception 'Research write authority required' using errcode='42501'; end if;
  if p_request is null or coalesce(length(trim(p_topic)),0) not between 1 and 180
    or coalesce(p_language,'') !~ '^[a-z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$'
    or jsonb_typeof(p_notes) is distinct from 'object' or length(p_notes::text) > 30000
    or jsonb_typeof(p_sources) is distinct from 'array' or length(p_sources::text) > 90000
  then raise exception 'Invalid research draft' using errcode='22023'; end if;
  if jsonb_array_length(p_sources) > 20 or exists (
    select 1 from jsonb_each(p_notes)
    where key not in ('platform','region','audience','goal','opportunities','keywords','intent','competitors')
      or jsonb_typeof(value)<>'string' or length(value #>> '{}')>5000
  ) then raise exception 'Invalid research fields' using errcode='22023'; end if;

  if p_seo is not null then
    if p_project is null or jsonb_typeof(p_seo) is distinct from 'object' or length(p_seo::text)>40000
       or coalesce(length(trim(p_seo->>'title')),0) not between 1 and 180
    then raise exception 'SEO packages require a project and title' using errcode='22023'; end if;
    if exists (select 1 from jsonb_each(p_seo)
      where key not in ('title','description','hook','hashtags','tags','outline','thumbnail')
        or jsonb_typeof(value)<>'string' or length(value #>> '{}')>10000)
    then raise exception 'Invalid SEO fields' using errcode='22023'; end if;
  end if;

  if p_project is not null then
    perform 1 from public.projects where id=p_project and brand_id=p_brand and archived_at is null for update;
    if not found then raise exception 'Project is unavailable' using errcode='P0002'; end if;
  end if;

  if p_base is not null then
    select * into previous from public.research_briefs where id=p_base and brand_id=p_brand;
    if not found then raise exception 'Research version is unavailable' using errcode='P0002'; end if;
    series_key := coalesce(previous.series_id,previous.id);
  else
    series_key := p_request;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_brand::text || ':' || series_key::text,0));

  select * into repeated from public.research_briefs where id=p_request and brand_id=p_brand;
  if found then
    if repeated.series_id=series_key and repeated.topic=trim(p_topic)
      and repeated.language=p_language and repeated.project_id is not distinct from p_project
      and repeated.recommendations=p_notes
      and coalesce((select jsonb_agg(jsonb_build_object('url',url,'title',title,'snippet',coalesce(evidence->>'excerpt',''),
        'retrievedAt',coalesce(evidence->>'reportedRetrievedAt','')) order by position)
        from public.research_sources where brand_id=p_brand and brief_id=p_request),'[]')=p_sources
      and (select content from public.seo_packages where brand_id=p_brand and research_brief_id=p_request)
        is not distinct from (case when p_seo is not null then p_seo || jsonb_build_object('language',p_language) end)
    then return repeated.id; end if;
    raise exception 'Save identifier is already in use' using errcode='23505';
  end if;
  if p_base is not null and exists (select 1 from public.research_briefs
    where brand_id=p_brand and series_id=series_key and version_no>previous.version_no)
  then raise exception 'A newer version exists' using errcode='40001'; end if;

  insert into public.research_briefs(id,brand_id,project_id,series_id,version_no,topic,language,recommendations)
    values(p_request,p_brand,p_project,series_key,coalesce(previous.version_no,0)+1,trim(p_topic),p_language,p_notes);
  for item in select value from jsonb_array_elements(p_sources) loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'Invalid citation' using errcode='22023'; end if;
    if exists (select 1 from jsonb_each(item)
      where key not in ('url','title','snippet','retrievedAt') or jsonb_typeof(value)<>'string')
      or coalesce(item->>'url','') !~ '^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'
      or strpos(item->>'url',chr(92))>0 or length(item->>'url')>2000
      or coalesce(length(trim(item->>'title')),0) not between 1 and 240
      or length(coalesce(item->>'snippet',''))>2000
    then raise exception 'Invalid citation URL or text' using errcode='22023'; end if;
    observation := null;
    if coalesce(item->>'retrievedAt','')<>'' then
      if item->>'retrievedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$'
      then raise exception 'Invalid citation timestamp' using errcode='22023'; end if;
      observation := (item->>'retrievedAt')::timestamptz;
      if observation > now()+interval '5 minutes' then raise exception 'Invalid citation timestamp' using errcode='22023'; end if;
    end if;
    insert into public.research_sources(brand_id,brief_id,url,title,retrieved_at,evidence,position)
      values(p_brand,p_request,item->>'url',item->>'title',observation,
        jsonb_build_object('excerpt',coalesce(item->>'snippet',''),'reportedRetrievedAt',coalesce(item->>'retrievedAt','')),
        saved_ordinal);
    saved_ordinal := saved_ordinal + 1;
  end loop;

  if p_seo is not null then
    select coalesce(max(version_no),0)+1 into seo_version
      from public.seo_packages where brand_id=p_brand and project_id=p_project;
    insert into public.seo_packages(brand_id,project_id,version_no,content,research_brief_id)
      values(p_brand,p_project,seo_version,p_seo || jsonb_build_object('language',p_language),p_request);
  end if;
  return p_request;
end;
$$;

revoke all on function public.cfa_save_research(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cfa_save_research(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) to authenticated;
commit;
