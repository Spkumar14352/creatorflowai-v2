begin;

create table public.workspace_settings(
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  revision integer not null default 1, timezone text not null default 'UTC',
  default_brand uuid, content_language text not null default 'en', content_type text,
  routing text not null default 'manual' check(routing in ('manual','economy','balanced','premium','local-first')),
  budget_project numeric(16,6) check(budget_project>=0), budget_workflow numeric(16,6) check(budget_workflow>=0),
  budget_daily numeric(16,6) check(budget_daily>=0), budget_monthly numeric(16,6) check(budget_monthly>=0),
  low_credits numeric(16,6) check(low_credits>=0),
  foreign key(workspace_id,default_brand) references public.brands(workspace_id,id)
);
create table public.settings_audit(
  id bigint generated always as identity primary key, workspace_id uuid references public.workspaces(id),
  actor uuid references auth.users(id) on delete set null, action text not null, target text, created_at timestamptz not null default now()
);
create table public.settings_data_requests(
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id), kind text not null check(kind in ('account_export','account_deletion','workspace_deletion')),
  state text not null default 'requested' check(state in ('requested','reviewing','closed')),
  created_at timestamptz not null default now()
);
create table public.ai_credentials(
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check(provider in ('openai','replicate')),
  revision integer not null check(revision>0), wrapped text, key_version integer not null check(key_version>0),
  state text not null check(state in ('verification_required','verified_auth','authentication_failed','restricted','temporarily_unavailable','disabled','deleted')),
  updated_at timestamptz not null default now(), verified_at timestamptz, tested_at timestamptz,
  primary key(workspace_id,provider)
);
create table public.settings_rate_limits(
  actor uuid not null references auth.users(id) on delete cascade, bucket text not null,
  hour timestamptz not null, calls int not null, primary key(actor,bucket)
);
create table public.notification_events(
  id bigint generated always as identity primary key, workspace_id uuid not null references public.workspaces(id),
  brand_id uuid, recipient uuid references auth.users(id) on delete cascade,
  category text not null check(category in ('production','approvals','publishing','agents','billing','integrations')),
  title text not null, target text not null, source_key text not null unique,
  created_at timestamptz not null default now(),
  foreign key(workspace_id,brand_id) references public.brands(workspace_id,id)
);
create index notification_events_workspace_idx on public.notification_events(workspace_id,id desc);
create table public.notification_reads(
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id bigint not null references public.notification_events(id) on delete cascade,
  is_read boolean not null, primary key(user_id,event_id)
);
do $$
declare t text;
begin
  foreach t in array array['workspace_settings','settings_audit','settings_data_requests','ai_credentials',
    'settings_rate_limits','notification_events','notification_reads'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  end loop;
end $$;

create function public.cfa_settings_role(p_workspace uuid,p_user uuid)
returns text language sql stable security definer set search_path='' as $$
  select role from public.workspace_members where workspace_id=p_workspace and user_id=p_user
$$;
create function public.cfa_settings_writer(p_workspace uuid,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.cfa_settings_role(p_workspace,p_user) in ('owner','manager'),false)
$$;

create function public.cfa_personal_settings(p_profile jsonb,p_preferences jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); prefs jsonb;
begin
  if actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if jsonb_typeof(p_profile) is distinct from 'object' or jsonb_typeof(p_preferences) is distinct from 'object'
    or length(coalesce(p_profile->>'name',''))>100 or length(p_preferences::text)>4000
    or coalesce(p_preferences->>'appearance','') not in ('system','light','dark')
    or coalesce(p_preferences->>'language','') not in ('en','te','hi','ta')
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_preferences->>'timezone')
    or exists(select 1 from jsonb_object_keys(p_preferences) k where k not in
       ('appearance','language','timezone','narration','subtitle','translation','reducedMotion','sidebar','dateFormat','clock','notice'))
    or exists(select 1 from jsonb_each(p_preferences) x where
      (x.key in ('narration','subtitle','translation') and (jsonb_typeof(x.value)<>'string' or x.value#>>'{}' not in ('en','te','hi','ta')))
      or (x.key='reducedMotion' and jsonb_typeof(x.value)<>'boolean')
      or (x.key='sidebar' and coalesce(x.value#>>'{}','') not in ('standard','compact'))
      or (x.key='dateFormat' and coalesce(x.value#>>'{}','') not in ('locale','iso'))
      or (x.key='clock' and coalesce(x.value#>>'{}','') not in ('locale','12h','24h')))
    then raise exception 'Invalid settings' using errcode='22023'; end if;
  if p_preferences ? 'notice' then
    if jsonb_typeof(p_preferences->'notice') is distinct from 'object' or exists(
      select 1 from jsonb_each(p_preferences->'notice') x where x.key not in ('production','approvals','publishing','agents','integrations')
         or jsonb_typeof(x.value)<>'boolean') then raise exception 'Invalid notification settings' using errcode='22023'; end if;
  end if;
  prefs:=(p_preferences-'appearance'-'language'-'timezone')||jsonb_build_object('creatorCategory',left(coalesce(p_profile->>'category',''),80));
  insert into public.profiles(user_id,display_name) values(actor,nullif(trim(p_profile->>'name'),''))
    on conflict(user_id) do update set display_name=excluded.display_name;
  insert into public.user_preferences(user_id,appearance,content_language,timezone,preferences)
    values(actor,p_preferences->>'appearance',p_preferences->>'language',p_preferences->>'timezone',prefs)
    on conflict(user_id) do update set appearance=excluded.appearance,content_language=excluded.content_language,
      timezone=excluded.timezone,preferences=user_preferences.preferences||excluded.preferences;
end $$;

create function public.cfa_settings_appearance(p_appearance text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or coalesce(p_appearance,'') not in ('system','light','dark')
    then raise exception 'Invalid appearance' using errcode='22023'; end if;
  insert into public.user_preferences(user_id,appearance) values(auth.uid(),p_appearance)
    on conflict(user_id) do update set appearance=excluded.appearance;
end $$;

create function public.cfa_settings_avatar(p_actor uuid,p_image text)
returns void language plpgsql security definer set search_path='' as $$
declare counted integer;
begin
  if p_actor is null or (p_image is not null and (length(p_image)>180000 or
    p_image !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'))
    then raise exception 'Invalid profile image' using errcode='22023'; end if;
  if p_image is not null then
    insert into public.settings_rate_limits(actor,bucket,hour,calls) values(p_actor,'avatar',date_trunc('hour',now()),1)
      on conflict(actor,bucket) do update set calls=case when settings_rate_limits.hour=excluded.hour then settings_rate_limits.calls+1 else 1 end,
        hour=excluded.hour returning calls into counted;
    if counted>12 then raise exception 'Profile upload limit' using errcode='54000'; end if;
  end if;
  insert into public.profiles(user_id,avatar_path) values(p_actor,p_image)
    on conflict(user_id) do update set avatar_path=excluded.avatar_path;
end $$;

create function public.cfa_write_workspace_settings(p_workspace uuid,p_expected integer,p_data jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare saved integer; brand uuid; n text;
begin
  if not public.cfa_settings_writer(p_workspace,auth.uid()) then raise exception 'Workspace manager required' using errcode='42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or length(p_data::text)>2500
    or coalesce(length(trim(p_data->>'name')),0) not between 1 and 100
    or coalesce(p_data->>'language','') not in ('en','te','hi','ta')
    or coalesce(p_data->>'routing','') not in ('manual','economy','balanced','premium','local-first')
    or (p_data->>'format' is not null and p_data->>'format' not in ('short_video','long_video','documentary','image','thumbnail','carousel','audio'))
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_data->>'timezone')
    then raise exception 'Invalid workspace settings' using errcode='22023'; end if;
  brand:=nullif(p_data->>'brand','')::uuid;
  if brand is not null and not exists(select 1 from public.brands where workspace_id=p_workspace and id=brand and archived_at is null
    and (public.cfa_settings_role(p_workspace,auth.uid())='owner' or public.cfa_can_read_brand(id)))
    then raise exception 'Brand unavailable' using errcode='22023'; end if;
  foreach n in array array['project','workflow','daily','monthly','low'] loop
    if p_data->>n is not null and (p_data->>n) !~ '^[0-9]{1,9}(\.[0-9]{1,6})?$'
      then raise exception 'Invalid advisory budget' using errcode='22023'; end if;
  end loop;
  insert into public.workspace_settings(workspace_id) values(p_workspace) on conflict do nothing;
  update public.workspace_settings set revision=revision+1,timezone=p_data->>'timezone',content_language=p_data->>'language',
    content_type=p_data->>'format',routing=p_data->>'routing',default_brand=brand,
    budget_project=(p_data->>'project')::numeric,budget_workflow=(p_data->>'workflow')::numeric,
    budget_daily=(p_data->>'daily')::numeric,budget_monthly=(p_data->>'monthly')::numeric,low_credits=(p_data->>'low')::numeric
    where workspace_id=p_workspace and revision=p_expected returning revision into saved;
  if not found then raise exception 'Workspace settings changed' using errcode='40001'; end if;
  update public.workspaces set name=trim(p_data->>'name') where id=p_workspace;
  insert into public.settings_audit(workspace_id,actor,action) values(p_workspace,auth.uid(),'workspace_settings_updated');
  return saved;
end $$;

create function public.cfa_settings_team(p_workspace uuid,p_member uuid,p_action text,p_role text,p_brand uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare existing text;
begin
  perform 1 from public.workspaces where id=p_workspace for update;
  if public.cfa_settings_role(p_workspace,auth.uid()) is distinct from 'owner' then raise exception 'Workspace owner required' using errcode='42501'; end if;
  select role into existing from public.workspace_members where workspace_id=p_workspace and user_id=p_member for update;
  if not found then raise exception 'Member unavailable' using errcode='22023'; end if;
  if p_action in ('role','remove') then
    if existing='owner' and (select count(*) from public.workspace_members where workspace_id=p_workspace and role='owner')<=1
      then raise exception 'The last workspace owner must remain' using errcode='22023'; end if;
    if p_action='remove' then delete from public.workspace_members where workspace_id=p_workspace and user_id=p_member;
    elsif coalesce(p_role,'') in ('owner','manager','creator','reviewer','publisher','viewer','billing') then
      update public.workspace_members set role=p_role where workspace_id=p_workspace and user_id=p_member;
    else raise exception 'Invalid role' using errcode='22023'; end if;
  elsif p_action in ('brand_role','brand_remove') then
    if not exists(select 1 from public.brands where workspace_id=p_workspace and id=p_brand and archived_at is null)
      then raise exception 'Brand unavailable' using errcode='22023'; end if;
    if p_action='brand_remove' then delete from public.brand_members where workspace_id=p_workspace and brand_id=p_brand and user_id=p_member;
    elsif coalesce(p_role,'') in ('manager','creator','reviewer','publisher','viewer') then
      insert into public.brand_members(workspace_id,brand_id,user_id,role) values(p_workspace,p_brand,p_member,p_role)
        on conflict(brand_id,user_id) do update set role=excluded.role;
    else raise exception 'Invalid brand role' using errcode='22023'; end if;
  else raise exception 'Invalid team action' using errcode='22023'; end if;
  insert into public.settings_audit(workspace_id,actor,action,target) values(p_workspace,auth.uid(),'team_'||p_action,p_member::text);
end $$;

create function public.cfa_settings_request(p_id uuid,p_kind text,p_workspace uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or coalesce(p_kind,'') not in ('account_export','account_deletion','workspace_deletion')
    or (p_kind='workspace_deletion' and public.cfa_settings_role(p_workspace,actor) is distinct from 'owner')
    or (p_kind<>'workspace_deletion' and p_workspace is not null)
    then raise exception 'Request unavailable' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,109));
  if exists(select 1 from public.settings_data_requests where user_id=actor and kind=p_kind and workspace_id is not distinct from p_workspace
    and state in ('requested','reviewing')) then
    return (select id from public.settings_data_requests where user_id=actor and kind=p_kind and workspace_id is not distinct from p_workspace
      and state in ('requested','reviewing') order by created_at desc limit 1);
  end if;
  insert into public.settings_data_requests(id,user_id,workspace_id,kind) values(p_id,actor,p_workspace,p_kind);
  return p_id;
end $$;

create function public.cfa_settings_provider_gate(p_workspace uuid,p_actor uuid,p_provider text)
returns boolean language plpgsql security definer set search_path='' as $$
declare counted integer;
begin
  if not public.cfa_settings_writer(p_workspace,p_actor) or coalesce(p_provider,'') not in ('openai','replicate')
    then return false; end if;
  insert into public.settings_rate_limits(actor,bucket,hour,calls) values(p_actor,'provider',date_trunc('hour',now()),1)
    on conflict(actor,bucket) do update set calls=case when settings_rate_limits.hour=excluded.hour then settings_rate_limits.calls+1 else 1 end,
      hour=excluded.hour returning calls into counted;
  return counted<=12;
end $$;

create function public.cfa_settings_credential_read(p_workspace uuid,p_actor uuid,p_provider text)
returns jsonb language sql stable security definer set search_path='' as $$
  select to_jsonb(c) from public.ai_credentials c where workspace_id=p_workspace and provider=p_provider
    and public.cfa_settings_writer(p_workspace,p_actor)
$$;

create function public.cfa_settings_credential_write(p_workspace uuid,p_actor uuid,p_provider text,p_expected int,p_action text,
  p_wrapped text default null,p_key_version int default null)
returns integer language plpgsql security definer set search_path='' as $$
declare old public.ai_credentials%rowtype; next_revision int;
begin
  if not public.cfa_settings_writer(p_workspace,p_actor) or coalesce(p_provider,'') not in ('openai','replicate')
    then raise exception 'Provider management denied' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||p_provider,109));
  select * into old from public.ai_credentials where workspace_id=p_workspace and provider=p_provider for update;
  if coalesce(old.revision,0) is distinct from p_expected then raise exception 'Credential revision changed' using errcode='40001'; end if;
  if p_action='save' and length(p_wrapped) between 40 and 12000 and p_key_version>0 then
    next_revision:=p_expected+1;
    insert into public.ai_credentials(workspace_id,provider,revision,wrapped,key_version,state)
      values(p_workspace,p_provider,next_revision,p_wrapped,p_key_version,'verification_required')
      on conflict(workspace_id,provider) do update set revision=excluded.revision,wrapped=excluded.wrapped,
        key_version=excluded.key_version,state=excluded.state,updated_at=now(),verified_at=null,tested_at=null;
  elsif p_action in ('disable','delete') and old.workspace_id is not null then
    -- Clear ciphertext and advance revision so in-flight tests cannot revive the record.
    next_revision:=p_expected+1;
    update public.ai_credentials set revision=next_revision,wrapped=null,state=case when p_action='delete' then 'deleted' else 'disabled' end,
      updated_at=now(),verified_at=null,tested_at=null where workspace_id=p_workspace and provider=p_provider;
  else raise exception 'Invalid credential operation' using errcode='22023'; end if;
  insert into public.settings_audit(workspace_id,actor,action,target) values(p_workspace,p_actor,'credential_'||p_action,p_provider);
  return next_revision;
end $$;

create function public.cfa_settings_credential_test(p_workspace uuid,p_actor uuid,p_provider text,p_expected int,p_state text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.cfa_settings_writer(p_workspace,p_actor) or coalesce(p_state,'') not in
    ('verified_auth','authentication_failed','restricted','temporarily_unavailable')
    then return false; end if;
  update public.ai_credentials set state=p_state,tested_at=now(),verified_at=case when p_state='verified_auth' then now() else null end
    where workspace_id=p_workspace and provider=p_provider and revision=p_expected and wrapped is not null;
  if not found then return false; end if;
  insert into public.settings_audit(workspace_id,actor,action,target) values(p_workspace,p_actor,'credential_'||p_state,p_provider);
  if p_state<>'verified_auth' then
    insert into public.notification_events(workspace_id,recipient,category,title,target,source_key)
    values(p_workspace,p_actor,'integrations','Provider credential verification needs attention','/settings',
      'credential:'||p_workspace||':'||p_provider||':'||p_expected||':'||p_actor||':'||p_state) on conflict(source_key) do nothing;
  end if;
  return true;
end $$;

create function public.cfa_settings_snapshot(p_workspace uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); member text; payload jsonb;
begin
  if actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  member:=public.cfa_settings_role(p_workspace,actor);
  if p_workspace is not null and member is null then raise exception 'Workspace unavailable' using errcode='42501'; end if;
  payload:=jsonb_build_object('profile',(select jsonb_build_object('name',display_name,'avatar',avatar_path) from public.profiles where user_id=actor),
    'personal',(select to_jsonb(s)-'id'-'user_id' from public.user_preferences s where user_id=actor),
    'requests',coalesce((select jsonb_agg(to_jsonb(r)-'user_id' order by created_at desc) from
      (select * from public.settings_data_requests where user_id=actor order by created_at desc limit 30) r),'[]'),
    'role',member);
  if member is null then return payload; end if;
  return payload||jsonb_build_object(
    'workspace',(select jsonb_build_object('name',w.name)||coalesce(to_jsonb(s)-'workspace_id','{}') from public.workspaces w
      left join public.workspace_settings s on s.workspace_id=w.id where w.id=p_workspace),
    'brands',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name)
      from public.brands b where b.workspace_id=p_workspace and b.archived_at is null
      and (member='owner' or public.cfa_can_read_brand(b.id))),'[]'),
    'team',case when member in ('owner','manager') then coalesce((select jsonb_agg(jsonb_build_object(
      'user',m.user_id,'role',m.role,'name',p.display_name,'brands',
      coalesce((select jsonb_agg(jsonb_build_object('id',bm.brand_id,'role',bm.role)) from public.brand_members bm
        where bm.workspace_id=p_workspace and bm.user_id=m.user_id and (member='owner' or public.cfa_can_read_brand(bm.brand_id))),'[]')))
      from public.workspace_members m left join public.profiles p on p.user_id=m.user_id where m.workspace_id=p_workspace),'[]') else '[]'::jsonb end,
    'credentials',case when member in ('owner','manager') then coalesce((select jsonb_agg(jsonb_build_object('provider',c.provider,
      'revision',c.revision,'state',c.state,'verified_at',c.verified_at,'updated_at',c.updated_at,'mask',case when c.wrapped is not null then '••••••••' end))
      from public.ai_credentials c where c.workspace_id=p_workspace),'[]') else '[]'::jsonb end,
    'storage',(select jsonb_build_object('versions',count(*),'bytes',sum(v.size_bytes),'generated',sum(v.size_bytes) filter
      (where exists(select 1 from public.generation_jobs j where j.brand_id=v.brand_id and j.output_version_id=v.id)))
      from public.asset_versions v join public.brands b on b.id=v.brand_id
      where b.workspace_id=p_workspace and v.verified_at is not null and public.cfa_can_read_brand(b.id)),
    'social',coalesce((select jsonb_agg(to_jsonb(c) order by c.display_name) from (
      select a.id,a.brand_id,a.platform,a.display_name,a.connection_state,a.verified_at,
        a.scopes @> array['https://www.googleapis.com/auth/youtube.upload'] as publishing,
        a.scopes @> array['https://www.googleapis.com/auth/yt-analytics.readonly'] as analytics
      from public.social_accounts a join public.brands b on b.id=a.brand_id
      where b.workspace_id=p_workspace and public.cfa_can_read_brand(b.id) order by a.created_at desc limit 50
    ) c),'[]'),
    'integrations',jsonb_build_object('billingTest',public.cfa_billing_test_access(p_workspace),
      'youtubePublishing',(select readiness from public.publishing_provider_config where platform='youtube'),
      'youtubeAnalytics',(select readiness from public.analytics_provider_config where platform='youtube')),
    'balance',public.cfa_wallet_balance(p_workspace));
end $$;

create function public.cfa_settings_defaults(p_workspace uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('format',s.content_type,
    'language',coalesce(s.content_language,p.content_language),'zone',coalesce(s.timezone,p.timezone),
    'brand',case when public.cfa_can_read_brand(s.default_brand) then s.default_brand end)
  from public.workspace_members m
  left join public.workspace_settings s on s.workspace_id=m.workspace_id
  left join public.user_preferences p on p.user_id=m.user_id
  where m.workspace_id=p_workspace and m.user_id=auth.uid()
$$;
revoke all on function public.cfa_settings_defaults(uuid) from public,anon,authenticated,service_role;
grant execute on function public.cfa_settings_defaults(uuid) to authenticated;

create function public.cfa_settings_models(p_brand uuid)
returns table(model_id uuid,provider text,model_key text,capability text,price_id uuid,credits numeric,unit text,verified_at timestamptz,details jsonb)
language sql stable security definer set search_path='' as $$
  select m.id,m.provider,m.model_key,m.capability,r.price_id,r.credits,p.unit,m.verified_at,
    jsonb_strip_nulls(jsonb_build_object('languages',m.capabilities->'languages'))
  from (
    select a.model_id,a.price_id,a.credits from public.cfa_assistant_offers(p_brand) a
    union select a.model_id,a.price_id,a.credits from public.cfa_scene_offers(p_brand) a
    union select a.model_id,a.price_id,a.credits from public.cfa_creative_offers(p_brand,'image') a
    union select a.model_id,a.price_id,a.credits from public.cfa_creative_offers(p_brand,'audio') a
  ) r join public.provider_models m on m.id=r.model_id join public.pricing_rates p on p.id=r.price_id
  order by m.provider,m.model_key,r.price_id
  limit 250
$$;

create function public.cfa_notification_emit()
returns trigger language plpgsql security definer set search_path='' as $$
declare v jsonb:=to_jsonb(new); previous jsonb; workspace uuid; brand uuid; recipient uuid;
  category text; message text; target text; state text;
begin
  if tg_op='UPDATE' then previous:=to_jsonb(old); end if;
  state:=coalesce(v->>'status',v->>'state',v->>'decision',v->>'connection_state');
  if tg_op='UPDATE' and state is not distinct from coalesce(previous->>'status',previous->>'state',previous->>'decision',previous->>'connection_state') then return new; end if;
  brand:=(v->>'brand_id')::uuid;
  if brand is not null then select workspace_id into workspace from public.brands where id=brand;
  else workspace:=(v->>'workspace_id')::uuid; end if;
  case tg_table_name
    when 'generation_jobs' then
      category:='production'; target:='/queue';
      if state in ('completed','failed') then message:=case when v->>'job_type' like '%render%' then 'Render ' else 'Generation ' end||state; end if;
    when 'exports' then
      category:='production'; target:='/exports';
      if state='verified' and v->>'export_type'<>'review_asset' then message:='Verified export ready'; end if;
    when 'review_requests' then
      category:='approvals'; target:='/approvals'; recipient:=(v->>'assigned_reviewer_id')::uuid;
      if recipient is not null then message:='Review requested'; end if;
    when 'review_decisions' then
      category:='approvals'; target:='/approvals';
      select requested_by into recipient from public.review_requests where id=(v->>'request_id')::uuid and brand_id=brand;
      if recipient is not null then message:='Review · '||replace(state,'_',' '); end if;
    when 'publishing_jobs' then
      category:='publishing'; target:='/publishing';
      if state in ('scheduled','published','failed','private_confirmed','reconciliation_required','blocked_by_approval','blocked_by_authentication')
        then message:='Publishing · '||replace(state,'_',' '); end if;
    when 'workflow_runs' then
      category:='agents'; target:='/agents';
      if state in ('awaiting_approval','completed','failed','blocked','awaiting_configuration','reconciliation_required') then message:='Workflow · '||replace(state,'_',' '); end if;
    when 'billing_orders' then
      category:='billing'; target:='/billing';
      if state in ('verified','payment_failed','refund_review','refunded','reconciliation_required') then message:='Test billing · '||replace(state,'_',' '); end if;
    when 'social_accounts' then
      category:='integrations'; target:='/publishing';
      if state='disconnected' then message:='Social account disconnected'; end if;
    else return new;
  end case;
  if workspace is not null and message is not null then
    insert into public.notification_events(workspace_id,brand_id,recipient,category,title,target,source_key)
      values(workspace,brand,recipient,category,message,target,tg_table_name||':'||(v->>'id')||':'||coalesce(state,'requested'))
      on conflict(source_key) do nothing;
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['generation_jobs','exports','review_requests','review_decisions','publishing_jobs','workflow_runs','billing_orders','social_accounts'] loop
    execute format('create trigger cfa_notify after insert or update on public.%I for each row execute function public.cfa_notification_emit()',t);
  end loop;
end $$;

create index if not exists cfa_settings_ledger_account on public.credit_ledger(account_id);
create function public.cfa_notify_low_credits()
returns trigger language plpgsql security definer set search_path='' as $$
declare workspace uuid; threshold numeric; available numeric;
begin
  if new.available_delta>=0 then return new; end if;
  select a.workspace_id,s.low_credits into workspace,threshold
    from public.credit_accounts a join public.workspace_settings s on s.workspace_id=a.workspace_id where a.id=new.account_id;
  if threshold is null then return new; end if;
  select sum(available_delta) into available from public.credit_ledger where account_id=new.account_id;
  if available<threshold and available-new.available_delta>=threshold then
    insert into public.notification_events(workspace_id,category,title,target,source_key)
      values(workspace,'billing','Workspace credits dropped below the advisory threshold','/billing','low_credits:'||new.id)
      on conflict(source_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.cfa_notify_low_credits() from public,anon,authenticated,service_role;
create trigger cfa_notify_low_credits after insert on public.credit_ledger for each row execute function public.cfa_notify_low_credits();

create function public.cfa_visible_notifications(p_workspace uuid,p_category text default null)
returns table(id bigint,brand_id uuid,category text,title text,target text,created_at timestamptz,is_read boolean)
language sql stable security definer set search_path='' as $$
  select n.id,n.brand_id,n.category,n.title,n.target,n.created_at,coalesce(r.is_read,false)
  from public.notification_events n left join public.notification_reads r on r.event_id=n.id and r.user_id=auth.uid()
    left join public.user_preferences p on p.user_id=auth.uid()
  where n.workspace_id=p_workspace and public.cfa_settings_role(p_workspace,auth.uid()) is not null
    and (p_category is null or n.category=p_category)
    and (n.recipient is null or n.recipient=auth.uid())
    and (n.brand_id is null or public.cfa_can_read_brand(n.brand_id))
    and (n.category<>'billing' or public.cfa_settings_role(p_workspace,auth.uid()) in ('owner','billing'))
    and (n.category='billing' or p.preferences#>>array['notice',n.category] is distinct from 'false')
$$;
create function public.cfa_notification_list(p_workspace uuid,p_category text default null,p_before bigint default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'unread',(select count(*) from public.cfa_visible_notifications(p_workspace,null) where not is_read),
    'items',coalesce((select jsonb_agg(to_jsonb(s) order by s.id desc) from
      (select * from public.cfa_visible_notifications(p_workspace,p_category) where p_before is null or id<p_before
       order by id desc limit 30) s),'[]'))
$$;
create function public.cfa_notification_read(p_workspace uuid,p_id bigint,p_read boolean default true)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or p_read is null or (p_id is null and not p_read) then raise exception 'Invalid notification action' using errcode='42501'; end if;
  insert into public.notification_reads(user_id,event_id,is_read)
    select auth.uid(),n.id,p_read from public.cfa_visible_notifications(p_workspace,null) n
    where (p_id is not null and n.id=p_id) or (p_id is null and not n.is_read)
    on conflict(user_id,event_id) do update set is_read=excluded.is_read;
end $$;

revoke all on function public.cfa_settings_role(uuid,uuid),public.cfa_settings_writer(uuid,uuid),
  public.cfa_personal_settings(jsonb,jsonb),public.cfa_settings_appearance(text),public.cfa_settings_avatar(uuid,text),
  public.cfa_write_workspace_settings(uuid,int,jsonb),public.cfa_settings_team(uuid,uuid,text,text,uuid),
  public.cfa_settings_request(uuid,text,uuid),public.cfa_settings_provider_gate(uuid,uuid,text),
  public.cfa_settings_credential_read(uuid,uuid,text),public.cfa_settings_credential_write(uuid,uuid,text,int,text,text,int),
  public.cfa_settings_credential_test(uuid,uuid,text,int,text),public.cfa_settings_snapshot(uuid),public.cfa_settings_models(uuid),
  public.cfa_notification_emit(),public.cfa_visible_notifications(uuid,text),public.cfa_notification_list(uuid,text,bigint),
  public.cfa_notification_read(uuid,bigint,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cfa_personal_settings(jsonb,jsonb),public.cfa_settings_appearance(text),
  public.cfa_write_workspace_settings(uuid,int,jsonb),public.cfa_settings_team(uuid,uuid,text,text,uuid),
  public.cfa_settings_request(uuid,text,uuid),public.cfa_settings_snapshot(uuid),public.cfa_settings_models(uuid),
  public.cfa_notification_list(uuid,text,bigint),public.cfa_notification_read(uuid,bigint,boolean) to authenticated;
grant execute on function public.cfa_settings_avatar(uuid,text),public.cfa_settings_provider_gate(uuid,uuid,text),
  public.cfa_settings_credential_read(uuid,uuid,text),public.cfa_settings_credential_write(uuid,uuid,text,int,text,text,int),
  public.cfa_settings_credential_test(uuid,uuid,text,int,text) to service_role;

create or replace function public.cfa_write_project(
  p_brand_id uuid, p_action text, p_project_id uuid default null,
  p_name text default null, p_content_type text default null, p_brief jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  role_name text;
  project_key uuid;
begin
  select member.role into role_name
    from public.brand_members member
    join public.workspace_members workspace_member using (workspace_id, user_id)
    join public.brands brand on brand.id = member.brand_id and brand.workspace_id = member.workspace_id
    where member.brand_id = p_brand_id and member.user_id = actor and brand.archived_at is null
    for share of member, workspace_member, brand;
  if role_name is null or role_name not in ('manager', 'creator') then
    raise exception 'Project write access is required' using errcode = '42501';
  end if;

  if p_action is null or p_action not in ('create', 'update', 'archive', 'restore') or
     ((p_action = 'create') <> (p_project_id is null)) then
    raise exception 'Invalid project operation' using errcode = '22023';
  end if;

  if p_action in ('create', 'update') then
    if coalesce(length(trim(p_name)), 0) not between 1 and 120 or
       p_content_type is null or p_content_type not in
         ('short_video', 'long_video', 'documentary', 'image', 'thumbnail', 'carousel', 'audio') or
       p_brief is null or pg_catalog.jsonb_typeof(p_brief) <> 'object' or length(p_brief::text) > 16000 or
       coalesce(pg_catalog.jsonb_typeof(p_brief->'description'), '') <> 'string' or
       coalesce(pg_catalog.jsonb_typeof(p_brief->'language'), '') <> 'string' or
       length(p_brief->>'description') > 3000 or
       p_brief->>'language' not in ('en', 'te', 'hi', 'ta', 'other') then
      raise exception 'Invalid project name, format or brief' using errcode = '22023';
    end if;
  end if;

  if p_action = 'create' then
    insert into public.projects(brand_id, name, content_type, brief, created_by)
      values (p_brand_id, trim(p_name), p_content_type,
        pg_catalog.jsonb_build_object('description', p_brief->>'description', 'language', p_brief->>'language'), actor)
      returning id into project_key;
  elsif p_action = 'update' then
    update public.projects set name = trim(p_name), content_type = p_content_type,
      brief = brief || pg_catalog.jsonb_build_object('description', p_brief->>'description', 'language', p_brief->>'language')
      where id = p_project_id and brand_id = p_brand_id and archived_at is null
      returning id into project_key;
  else
    update public.projects set archived_at = case when p_action = 'archive' then coalesce(archived_at, now()) else null end
      where id = p_project_id and brand_id = p_brand_id
      returning id into project_key;
  end if;

  if project_key is null then raise exception 'Project is unavailable' using errcode = 'P0002'; end if;
  return project_key;
end;
$$;
commit;
