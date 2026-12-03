begin;

create table public.factory_series (
 id uuid primary key default gen_random_uuid(),
 brand_id uuid not null references public.brands(id),
 owner_id uuid not null references auth.users(id),
 revision integer not null default 1 check(revision > 0),
 archived_at timestamptz,
 unique(brand_id,id)
);

create table public.factory_series_versions (
 brand_id uuid not null,
 series_id uuid not null,
 revision integer not null,
 name text not null check(length(name) between 1 and 120),
 language text not null check(language in ('en','te','hi','ta','other')),
 short_seconds integer not null check(short_seconds between 6 and 90),
 long_seconds integer not null check(long_seconds between 91 and 1200),
 editorial jsonb not null check(jsonb_typeof(editorial)='object' and length(editorial::text)<=16000),
 actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,series_id,revision),
 foreign key(brand_id,series_id) references public.factory_series(brand_id,id)
);

create table public.factory_vault (
 brand_id uuid not null references public.brands(id),
 id uuid not null default gen_random_uuid(),
 revision integer not null default 1 check(revision > 0),
 archived_at timestamptz,
 primary key(brand_id,id)
);

create table public.factory_vault_versions (
 brand_id uuid not null,
 vault_id uuid not null,
 revision integer not null,
 title text not null check(length(title) between 1 and 250),
 category text not null check(length(category) between 1 and 60),
 source_url text not null check(length(source_url)<=2000 and source_url ~ '^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]]*)?$' and source_url !~ '[[:space:]@]' and strpos(source_url,chr(92))=0),
 research_source_id uuid,
 evidence jsonb not null check(jsonb_typeof(evidence)='object' and length(evidence::text)<=16000),
 verification text not null default 'unreviewed' check(verification in ('unreviewed','editor_verified','rejected')),
 actor_id uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,vault_id,revision),
 foreign key(brand_id,vault_id) references public.factory_vault(brand_id,id),
 foreign key(brand_id,research_source_id) references public.research_sources(brand_id,id)
);

create table public.factory_topics (
 brand_id uuid not null,
 id uuid not null default gen_random_uuid(),
 series_id uuid not null,
 vault_id uuid,
 vault_revision integer,
 title text not null check(length(title) between 1 and 180),
 title_key text generated always as (trim(regexp_replace(lower(title),'[[:space:]]+',' ','g'))) stored,
 rationale text not null default '' check(length(rationale)<=4000),
 format text not null check(format in ('short','long')),
 state text not null default 'proposed' check(state in ('proposed','approved','rejected')),
 reviewed_by uuid references auth.users(id),
 reviewed_at timestamptz,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 primary key(brand_id,id),
 unique(brand_id,series_id,id),
 foreign key(brand_id,series_id) references public.factory_series(brand_id,id),
 foreign key(brand_id,vault_id,vault_revision) references public.factory_vault_versions(brand_id,vault_id,revision),
 check((vault_id is null)=(vault_revision is null))
);
create index factory_topic_duplicate on public.factory_topics(brand_id,series_id,title_key);

create table public.factory_episodes (
 brand_id uuid not null,
 id uuid not null default gen_random_uuid(),
 topic_id uuid not null,
 series_id uuid not null,
 series_revision integer not null,
 project_id uuid not null,
 research_id uuid,
 workflow_id uuid unique,
 planned_date date,
 target_seconds integer not null check(target_seconds between 1 and 1200),
 created_at timestamptz not null default now(),
 primary key(brand_id,id),
 unique(brand_id,topic_id),
 unique(brand_id,project_id),
 foreign key(brand_id,series_id,topic_id) references public.factory_topics(brand_id,series_id,id),
 foreign key(brand_id,series_id,series_revision) references public.factory_series_versions(brand_id,series_id,revision),
 foreign key(brand_id,project_id) references public.projects(brand_id,id),
 foreign key(brand_id,research_id) references public.research_briefs(brand_id,id),
 foreign key(brand_id,workflow_id) references public.workflow_runs(brand_id,id)
);

create table public.factory_schedules (
 brand_id uuid not null,
 id uuid not null default gen_random_uuid(),
 series_id uuid not null,
 actor_id uuid not null references auth.users(id),
 format text not null check(format in ('short','long')),
 weekdays smallint[] not null check(cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
 local_time time not null check(local_time<'24:00'::time),
 zone text not null,
 starts_on date not null,
 ends_on date check(ends_on>=starts_on),
 vault_collection text check(length(vault_collection) between 1 and 80),
 enabled boolean not null default false,
 primary key(brand_id,id),
 unique(brand_id,series_id,id),
 foreign key(brand_id,series_id) references public.factory_series(brand_id,id)
);

create table public.factory_schedule_policy (
 workspace_id uuid primary key references public.workspaces(id),
 enabled boolean not null default false
);
alter table public.factory_schedule_policy enable row level security;
revoke all on public.factory_schedule_policy from public,anon,authenticated,service_role;

alter table public.worker_scheduler_slots drop constraint worker_scheduler_slots_lane_check;
alter table public.worker_scheduler_slots add check(lane in
 ('scene','assistant','byok','agents','media','render','publishing','analytics','billing','operations','factory'));

create table public.factory_occurrences (
 brand_id uuid not null,
 series_id uuid not null,
 schedule_id uuid not null,
 series_revision integer not null,
 local_date date not null,
 scheduled_at timestamptz not null,
 topic_id uuid,
 recorded_at timestamptz not null default now(),
 primary key(brand_id,schedule_id,local_date),
 foreign key(brand_id,series_id,schedule_id) references public.factory_schedules(brand_id,series_id,id),
 foreign key(brand_id,series_id,topic_id) references public.factory_topics(brand_id,series_id,id),
 foreign key(brand_id,series_id,series_revision) references public.factory_series_versions(brand_id,series_id,revision)
);

create function public.cfa_factory_can_edit(p_brand uuid,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.cfa_release_user_allowed(p_user) and exists(
  select 1 from public.brand_members m join public.workspace_members w using(workspace_id,user_id)
  join public.brands b on b.id=m.brand_id and b.workspace_id=m.workspace_id
  join auth.users u on u.id=m.user_id
  where m.brand_id=p_brand and m.user_id=p_user and m.role in ('manager','creator') and b.archived_at is null
  and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
 );
$$;

do $$
declare relation text;
begin
 foreach relation in array array['factory_series','factory_series_versions','factory_vault','factory_vault_versions',
   'factory_topics','factory_episodes','factory_schedules','factory_occurrences'] loop
   execute format('alter table public.%I enable row level security',relation);
   execute format('revoke all on public.%I from public,anon,authenticated,service_role',relation);
   execute format('grant select on public.%I to authenticated',relation);
   execute format('create policy factory_read on public.%I for select to authenticated using ((select public.cfa_release_current_user_allowed()) and public.cfa_can_read_brand(brand_id))',relation);
 end loop;
end;
$$;

create table public.factory_research_limits (
 actor_id uuid primary key references auth.users(id) on delete cascade,
 last_request timestamptz not null
);
alter table public.factory_research_limits enable row level security;
revoke all on public.factory_research_limits from public,anon,authenticated,service_role;

create function public.cfa_factory_research_slot(p_brand uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory research access required' using errcode='42501'; end if;
 insert into public.factory_research_limits(actor_id,last_request) values(auth.uid(),clock_timestamp())
 on conflict(actor_id) do update set last_request=excluded.last_request
 where factory_research_limits.last_request<clock_timestamp()-interval '10 seconds';
 return found;
end;
$$;
revoke all on function public.cfa_factory_research_slot(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_research_slot(uuid) to authenticated;

create function public.cfa_factory_save_series(p_brand uuid,p_id uuid,p_expected integer,p_name text,p_language text,
 p_short integer,p_long integer,p_editorial jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare item uuid:=p_id; next_revision integer;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 if item is null then
   insert into public.factory_series(brand_id,owner_id) values(p_brand,auth.uid()) returning id,revision into item,next_revision;
 else
   update public.factory_series set revision=revision+1 where brand_id=p_brand and id=item
     and archived_at is null and revision=p_expected returning revision into next_revision;
   if not found then raise exception 'Series changed or is unavailable' using errcode='40001'; end if;
 end if;
 insert into public.factory_series_versions values(p_brand,item,next_revision,trim(p_name),p_language,p_short,p_long,p_editorial,auth.uid(),now());
 return item;
end;
$$;

create function public.cfa_factory_save_vault(p_brand uuid,p_id uuid,p_expected integer,p_title text,p_category text,
 p_url text,p_research uuid,p_evidence jsonb,p_verification text)
returns uuid language plpgsql security definer set search_path='' as $$
declare item uuid:=p_id; next_revision integer; source_row public.research_sources%rowtype;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 if p_research is not null then
   select * into source_row from public.research_sources where brand_id=p_brand and id=p_research;
   if not found then raise exception 'Research source unavailable' using errcode='42501'; end if;
   p_url:=source_row.url;
   p_evidence:=p_evidence || jsonb_build_object('researchTitle',source_row.title,'retrievedAt',source_row.retrieved_at);
 end if;
 if item is null then
   insert into public.factory_vault(brand_id) values(p_brand) returning id,revision into item,next_revision;
 else
   update public.factory_vault set revision=revision+1 where brand_id=p_brand and id=item
     and archived_at is null and revision=p_expected returning revision into next_revision;
   if not found then raise exception 'Vault item changed or is unavailable' using errcode='40001'; end if;
 end if;
 insert into public.factory_vault_versions values(p_brand,item,next_revision,trim(p_title),trim(p_category),p_url,p_research,
   p_evidence,p_verification,auth.uid(),now());
 return item;
end;
$$;

create function public.cfa_factory_topic(p_brand uuid,p_series uuid,p_title text,p_format text,p_rationale text,p_vault uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare item uuid; source_revision integer;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 perform 1 from public.factory_series where brand_id=p_brand and id=p_series and archived_at is null for update;
 if not found then raise exception 'Series unavailable' using errcode='42501'; end if;
 if p_vault is not null then
   select revision into source_revision from public.factory_vault where brand_id=p_brand and id=p_vault and archived_at is null;
   if not found then raise exception 'Vault source unavailable' using errcode='42501'; end if;
 end if;
 insert into public.factory_topics(brand_id,series_id,title,format,rationale,vault_id,vault_revision,created_by)
 values(p_brand,p_series,trim(p_title),p_format,p_rationale,p_vault,source_revision,auth.uid()) returning id into item;
 return item;
end;
$$;

create function public.cfa_factory_review(p_brand uuid,p_topic uuid,p_state text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) or not exists(select 1 from public.brand_members
    where brand_id=p_brand and user_id=auth.uid() and role='manager')
 then raise exception 'Editorial manager access required' using errcode='42501'; end if;
 update public.factory_topics set state=p_state,reviewed_by=auth.uid(),reviewed_at=now()
 where brand_id=p_brand and id=p_topic and state='proposed' and p_state in ('approved','rejected');
 if not found then raise exception 'Topic already decided or unavailable' using errcode='22023'; end if;
end;
$$;

create function public.cfa_factory_episode(p_brand uuid,p_topic uuid,p_date date)
returns uuid language plpgsql security definer set search_path='' as $$
declare topic public.factory_topics%rowtype; version public.factory_series_versions%rowtype; source public.factory_vault_versions%rowtype; item uuid; project uuid; research uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 select * into topic from public.factory_topics where brand_id=p_brand and id=p_topic and state='approved' for update;
 if not found then raise exception 'An approved topic is required' using errcode='42501'; end if;
 select id into item from public.factory_episodes where brand_id=p_brand and topic_id=p_topic;
 if found then return item; end if;
 select v.* into version from public.factory_series s join public.factory_series_versions v
   on (v.brand_id,v.series_id,v.revision)=(s.brand_id,s.id,s.revision)
   where s.brand_id=p_brand and s.id=topic.series_id and s.archived_at is null for share of s;
 if not found then raise exception 'Series unavailable' using errcode='42501'; end if;
 project:=public.cfa_write_project(p_brand,'create',null,left(topic.title,120),case topic.format when 'short' then 'short_video' else 'long_video' end,
    jsonb_build_object('description',left(topic.rationale,3000),'language',version.language));
 if topic.vault_id is not null then
   select * into source from public.factory_vault_versions where brand_id=p_brand and vault_id=topic.vault_id and revision=topic.vault_revision;
   research:=public.cfa_save_research(p_brand,project,null,gen_random_uuid(),topic.title,
    case version.language when 'other' then 'und' else version.language end,
    jsonb_build_object('goal',topic.rationale,'opportunities','Vault source '||source.vault_id||' revision '||source.revision||' · '||source.verification),
    jsonb_build_array(jsonb_build_object('url',source.source_url,'title',left(source.title,240),'snippet','','retrievedAt','')),null);
 end if;
 insert into public.factory_episodes(brand_id,topic_id,series_id,series_revision,project_id,research_id,planned_date,target_seconds)
 values(p_brand,p_topic,topic.series_id,version.revision,project,research,p_date,
   case topic.format when 'short' then version.short_seconds else version.long_seconds end) returning id into item;
 return item;
end;
$$;

create function public.cfa_factory_workflow(p_brand uuid,p_episode uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare entry public.factory_episodes%rowtype; title text; item uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) then raise exception 'Factory edit access required' using errcode='42501'; end if;
 select * into entry from public.factory_episodes where brand_id=p_brand and id=p_episode for update;
 if not found then raise exception 'Episode unavailable' using errcode='42501'; end if;
 if entry.workflow_id is not null then return entry.workflow_id; end if;
 select t.title into title from public.factory_topics t where t.brand_id=p_brand and t.id=entry.topic_id;
 item:=public.cfa_agent_build(p_brand,entry.project_id,gen_random_uuid(),
    case when entry.target_seconds<=90 then 'short' else 'documentary' end,
    'Plan an episode for '||title||' with a target of '||entry.target_seconds||' seconds. Treat sources as evidence and request the existing human approvals.',0);
 update public.factory_episodes set workflow_id=item where brand_id=p_brand and id=p_episode;
 return item;
end;
$$;
revoke all on function public.cfa_factory_workflow(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_workflow(uuid,uuid) to authenticated;

create function public.cfa_factory_save_schedule(p_brand uuid,p_series uuid,p_format text,p_days smallint[],
 p_time time,p_zone text,p_start date,p_end date,p_collection text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare item uuid;
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) or not exists(select 1 from public.brand_members
    where brand_id=p_brand and user_id=auth.uid() and role='manager')
 then raise exception 'Schedule manager access required' using errcode='42501'; end if;
 if not exists(select 1 from pg_timezone_names where name=p_zone)
 then raise exception 'IANA time zone required' using errcode='22023'; end if;
 insert into public.factory_schedules(brand_id,series_id,actor_id,format,weekdays,local_time,zone,starts_on,ends_on,vault_collection)
 values(p_brand,p_series,auth.uid(),p_format,p_days,p_time,p_zone,p_start,p_end,nullif(trim(p_collection),'')) returning id into item;
 return item;
end;
$$;

create function public.cfa_factory_set_schedule(p_brand uuid,p_id uuid,p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.cfa_factory_can_edit(p_brand,auth.uid()) or not exists(select 1 from public.brand_members
    where brand_id=p_brand and user_id=auth.uid() and role='manager')
 then raise exception 'Schedule manager access required' using errcode='42501'; end if;
 if p_enabled and (not exists(select 1 from public.release_controls where environment='staging')
   or not exists(select 1 from public.factory_schedule_policy p join public.brands b on b.workspace_id=p.workspace_id
     where b.id=p_brand and p.enabled)) then
   raise exception 'Staging and workspace scheduling approval required' using errcode='42501';
 end if;
 update public.factory_schedules set enabled=p_enabled,
   actor_id=case when p_enabled then auth.uid() else actor_id end where brand_id=p_brand and id=p_id;
 if not found then raise exception 'Schedule unavailable' using errcode='42501'; end if;
end;
$$;

create function public.cfa_factory_record_due()
returns integer language plpgsql security definer set search_path='' as $$
declare inserted integer:=0; occurrence public.factory_occurrences%rowtype;
 scheduled public.factory_schedules%rowtype; source public.factory_vault_versions%rowtype; proposal uuid;
begin
 -- No hosted dispatch. Only a manually authorized staging operator can enable
 -- individual schedules by SQL. A due run writes a planning occurrence only.
 if not exists(select 1 from public.release_controls where environment='staging') then return 0; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('cfa.factory.schedule.scan',0)) then return 0; end if;
 for occurrence in
 with candidates as (
  select sc.brand_id,sc.series_id,sc.id,s.revision,(now() at time zone sc.zone)::date as local_date,
    (((now() at time zone sc.zone)::date + sc.local_time) at time zone sc.zone) as due
  from public.factory_schedules sc join public.factory_series s on (s.brand_id,s.id)=(sc.brand_id,sc.series_id)
  join public.brands b on b.id=sc.brand_id
  join public.factory_schedule_policy p on p.workspace_id=b.workspace_id and p.enabled
  where sc.enabled and s.archived_at is null
   and (now() at time zone sc.zone)::date between sc.starts_on and coalesce(sc.ends_on,'infinity'::date)
   and extract(isodow from now() at time zone sc.zone)=any(sc.weekdays)
   and public.cfa_factory_can_edit(sc.brand_id,sc.actor_id)
   and exists(select 1 from public.brand_members m where m.brand_id=sc.brand_id and m.user_id=sc.actor_id and m.role='manager')
   and not exists(select 1 from public.factory_occurrences x where x.brand_id=sc.brand_id and x.schedule_id=sc.id
    and x.local_date=(now() at time zone sc.zone)::date)
   and (((now() at time zone sc.zone)::date + sc.local_time) at time zone sc.zone) between now()-interval '15 minutes' and now()
  order by sc.brand_id,sc.id limit 100 for update of sc skip locked
 )
 insert into public.factory_occurrences(brand_id,series_id,schedule_id,series_revision,local_date,scheduled_at)
 select brand_id,series_id,id,revision,local_date,due from candidates on conflict do nothing returning *
 loop
   inserted:=inserted+1;
   select * into scheduled from public.factory_schedules where brand_id=occurrence.brand_id and id=occurrence.schedule_id;
   if scheduled.vault_collection is null then continue; end if;
   perform 1 from public.factory_series where brand_id=occurrence.brand_id and id=occurrence.series_id for update;
   select v.* into source from public.factory_vault h join public.factory_vault_versions v
     on (v.brand_id,v.vault_id,v.revision)=(h.brand_id,h.id,h.revision)
   where h.brand_id=occurrence.brand_id and h.archived_at is null and v.verification='editor_verified'
     and v.evidence->>'collection'=scheduled.vault_collection
     and not exists(select 1 from public.factory_topics t where t.brand_id=h.brand_id
       and t.series_id=occurrence.series_id and t.vault_id=h.id)
   order by v.created_at,v.vault_id limit 1;
   if not found then continue; end if;
   insert into public.factory_topics(brand_id,series_id,title,format,rationale,vault_id,vault_revision,created_by)
   values(occurrence.brand_id,occurrence.series_id,left(source.title,180),scheduled.format,
     'Suggested from the configured editorial collection. Review the pinned evidence before approval.',
     source.vault_id,source.revision,scheduled.actor_id) returning id into proposal;
   update public.factory_occurrences set topic_id=proposal where brand_id=occurrence.brand_id
     and schedule_id=occurrence.schedule_id and local_date=occurrence.local_date;
 end loop;
 return inserted;
end;
$$;

revoke all on function public.cfa_factory_can_edit(uuid,uuid),public.cfa_factory_record_due(),
 public.cfa_factory_save_series(uuid,uuid,integer,text,text,integer,integer,jsonb),
 public.cfa_factory_save_vault(uuid,uuid,integer,text,text,text,uuid,jsonb,text),
 public.cfa_factory_topic(uuid,uuid,text,text,text,uuid),public.cfa_factory_review(uuid,uuid,text),
 public.cfa_factory_episode(uuid,uuid,date),public.cfa_factory_save_schedule(uuid,uuid,text,smallint[],time,text,date,date,text),
 public.cfa_factory_set_schedule(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cfa_factory_record_due() to service_role;
grant execute on function public.cfa_factory_save_series(uuid,uuid,integer,text,text,integer,integer,jsonb),
 public.cfa_factory_save_vault(uuid,uuid,integer,text,text,text,uuid,jsonb,text),
 public.cfa_factory_topic(uuid,uuid,text,text,text,uuid),public.cfa_factory_review(uuid,uuid,text),
 public.cfa_factory_episode(uuid,uuid,date),public.cfa_factory_save_schedule(uuid,uuid,text,smallint[],time,text,date,date,text),
 public.cfa_factory_set_schedule(uuid,uuid,boolean) to authenticated;

commit;
