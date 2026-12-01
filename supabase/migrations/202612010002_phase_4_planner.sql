begin;
alter table public.campaigns add column archived_at timestamptz;
alter table public.planner_items
  add column description text not null default '',
  add column content_format text,
  add column deadline_at timestamptz,
  add column production_stage text check (production_stage in
    ('idea','researching','scriptwriting','in_production','editing','ready_for_review','planned')),
  add column repeated_from uuid;
alter table public.planner_items add constraint planner_repeat_origin_fk
  foreign key(brand_id,repeated_from) references public.planner_items(brand_id,id) on delete set null (repeated_from);
create unique index planner_recurring_date_idx on public.planner_items(repeated_from,planned_at)
  where repeated_from is not null;
create index planner_brand_date_idx on public.planner_items(brand_id,planned_at,id);

create function public.cfa_write_campaign(p_brand uuid,p_id uuid,p_name text,p_objective text,p_start date,p_end date,p_archive boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Planning write access required' using errcode='42501'; end if;
  if p_id is null or coalesce(length(trim(p_name)),0) not between 1 and 120 or length(coalesce(p_objective,''))>3000
    or p_end<p_start then raise exception 'Invalid campaign' using errcode='22023'; end if;
  insert into public.campaigns(id,brand_id,name,objective,starts_on,ends_on,archived_at)
    values(p_id,p_brand,trim(p_name),p_objective,p_start,p_end,case when p_archive then now() end)
  on conflict(id) do update set name=excluded.name,objective=excluded.objective,starts_on=excluded.starts_on,
    ends_on=excluded.ends_on,archived_at=excluded.archived_at where campaigns.brand_id=p_brand
  returning id into saved;
  if saved is null then raise exception 'Campaign unavailable' using errcode='P0002'; end if;
  return saved;
end;
$$;

create function public.cfa_write_planner(p_brand uuid,p_id uuid,p_action text,p_title text default null,
  p_description text default null,p_project uuid default null,p_campaign uuid default null,p_platform text default null,
  p_format text default null,p_planned timestamptz default null,p_deadline timestamptz default null,
  p_timezone text default 'UTC',p_stage text default 'idea',p_repeat integer default 0)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; week integer; row_data public.planner_items%rowtype;
begin
  if public.cfa_creative_writer(p_brand,false) is null then raise exception 'Planning write access required' using errcode='42501'; end if;
  if p_id is null or coalesce(p_action,'') not in ('save','delete','reschedule') then
    raise exception 'Invalid planner operation' using errcode='22023'; end if;
  if p_action='delete' then
    delete from public.planner_items where id=p_id and brand_id=p_brand and status<>'published' returning id into saved;
  elsif p_action='reschedule' then
    if p_planned is null then raise exception 'Choose a planned date' using errcode='22023'; end if;
    update public.planner_items set planned_at=p_planned
      where id=p_id and brand_id=p_brand and status<>'published' returning id into saved;
  else
    if coalesce(length(trim(p_title)),0) not between 1 and 160 or length(coalesce(p_description,''))>8000
      or coalesce(p_stage,'') not in ('idea','researching','scriptwriting','in_production','editing','ready_for_review','planned')
      or p_repeat is null or p_repeat not between 0 and 12 or (p_repeat>0 and p_planned is null)
      or coalesce(p_platform,'') not in ('','YouTube','Instagram','TikTok','LinkedIn','Other')
      or coalesce(p_format,'') not in ('','short_video','long_video','documentary','image','thumbnail','carousel','audio')
      or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone)
    then raise exception 'Invalid planner item' using errcode='22023'; end if;
    if p_project is not null and not exists(select 1 from public.projects where brand_id=p_brand and id=p_project and archived_at is null)
    then raise exception 'Project unavailable' using errcode='P0002'; end if;
    if p_campaign is not null and not exists(select 1 from public.campaigns where brand_id=p_brand and id=p_campaign)
    then raise exception 'Campaign unavailable' using errcode='P0002'; end if;

    insert into public.planner_items(id,brand_id,project_id,campaign_id,title,description,platform,content_format,planned_at,
      deadline_at,timezone,production_stage,status)
    values(p_id,p_brand,p_project,p_campaign,trim(p_title),coalesce(p_description,''),p_platform,p_format,p_planned,
      p_deadline,p_timezone,p_stage,case when p_stage='idea' then 'idea' else 'planned' end)
    on conflict(id) do update set project_id=excluded.project_id,campaign_id=excluded.campaign_id,title=excluded.title,
      description=excluded.description,platform=excluded.platform,content_format=excluded.content_format,planned_at=excluded.planned_at,
      deadline_at=excluded.deadline_at,timezone=excluded.timezone,production_stage=excluded.production_stage,status=excluded.status
      where planner_items.brand_id=p_brand and planner_items.status<>'published'
    returning * into row_data;
    saved := row_data.id;
    if saved is not null then
      for week in 1..p_repeat loop
        insert into public.planner_items(brand_id,project_id,campaign_id,title,description,platform,content_format,
          planned_at,deadline_at,timezone,production_stage,status,repeated_from)
        values(p_brand,p_project,p_campaign,row_data.title,row_data.description,p_platform,p_format,
          ((p_planned at time zone p_timezone)+make_interval(days=>7*week)) at time zone p_timezone,
          ((p_deadline at time zone p_timezone)+make_interval(days=>7*week)) at time zone p_timezone,
          p_timezone,p_stage,row_data.status,p_id)
        on conflict(repeated_from,planned_at) where repeated_from is not null do nothing;
      end loop;
    end if;
  end if;
  if saved is null then raise exception 'Planning item unavailable' using errcode='P0002'; end if;
  return saved;
end;
$$;

revoke all on function public.cfa_write_campaign(uuid,uuid,text,text,date,date,boolean),
  public.cfa_write_planner(uuid,uuid,text,text,text,uuid,uuid,text,text,timestamptz,timestamptz,text,text,integer)
from public,anon,authenticated,service_role;
grant execute on function public.cfa_write_campaign(uuid,uuid,text,text,date,date,boolean),
  public.cfa_write_planner(uuid,uuid,text,text,text,uuid,uuid,text,text,timestamptz,timestamptz,text,text,integer)
to authenticated;
commit;
