begin;
create table public.release_controls (
 singleton boolean primary key default true check(singleton),
 environment text not null check(environment in ('staging','production')),
 project_ref text not null check(project_ref ~ '^[a-z0-9]{20}$'),
 mode text not null default 'disabled' check(mode in ('disabled','private_beta')),
 max_projects_per_workspace integer check(max_projects_per_workspace>0),
 check(mode='disabled' or environment='staging')
);
create table public.release_beta_testers (
 user_id uuid primary key references auth.users(id) on delete cascade,
 approved_at timestamptz not null default now(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 check(expires_at>approved_at)
);
alter table public.release_controls enable row level security;
alter table public.release_beta_testers enable row level security;
revoke all on public.release_controls,public.release_beta_testers from public,anon,authenticated,service_role;

create function public.cfa_release_user_allowed(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.release_controls where mode='private_beta')
  or exists(select 1 from public.release_beta_testers t join auth.users u on u.id=t.user_id
   where u.id=p_user and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) and t.revoked_at is null and t.expires_at>now())
  or coalesce(p_user=auth.uid() and public.cfa_platform_allowed('security'),false);
$$;

create function public.cfa_release_current_user_allowed()
returns boolean language sql stable security definer set search_path='' as $$
 select public.cfa_release_user_allowed(auth.uid());
$$;

-- Installed as the PostgREST pre-request hook only after staged configuration review.
create function public.cfa_release_pre_request()
returns void language plpgsql set search_path='' as $$
declare caller text:=coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role',current_setting('role',true));
begin
 if caller in ('anon','service_role') then return; end if;
 if not public.cfa_release_current_user_allowed()
 then raise exception 'Private beta access is required' using errcode='42501'; end if;
end;
$$;

create function public.cfa_release_identity()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('environment',environment,'projectRef',project_ref,'mode',mode) from public.release_controls;
$$;

create function public.cfa_release_project_limit()
returns trigger language plpgsql security definer set search_path='' as $$
declare ceiling integer; scope uuid;
begin
 select max_projects_per_workspace into ceiling from public.release_controls where mode='private_beta';
 if ceiling is null or new.archived_at is not null then return new; end if;
 if tg_op='UPDATE' and old.archived_at is null then return new; end if;
 select workspace_id into scope from public.brands where id=new.brand_id;
 perform 1 from public.workspaces where id=scope for update;
 if (select count(*) from public.projects p join public.brands b on b.id=p.brand_id
   where b.workspace_id=scope and p.archived_at is null)>=ceiling
 then raise exception 'Private beta project limit reached' using errcode='23514'; end if;
 return new;
end;
$$;
create trigger cfa_release_project_limit before insert or update of archived_at on public.projects for each row execute function public.cfa_release_project_limit();

create function public.cfa_release_control_summary()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.cfa_platform_allowed('security') then raise exception 'Platform access denied' using errcode='42501'; end if;
 return jsonb_build_object('mode',coalesce((select mode from public.release_controls),'unconfigured'),
  'environment',coalesce((select environment from public.release_controls),'unconfigured'),
  'approvedTesters',(select count(*) from public.release_beta_testers t join auth.users u on u.id=t.user_id
   where u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) and t.revoked_at is null and t.expires_at>now()),
  'projectLimit',(select max_projects_per_workspace from public.release_controls));
end;
$$;

revoke all on function public.cfa_release_user_allowed(uuid),public.cfa_release_pre_request(),
 public.cfa_release_identity(),public.cfa_release_current_user_allowed(),public.cfa_release_project_limit(),public.cfa_release_control_summary()
 from public,anon,authenticated,service_role;
grant execute on function public.cfa_release_pre_request() to anon,authenticated,service_role;
grant execute on function public.cfa_release_user_allowed(uuid),public.cfa_release_identity() to service_role;
grant execute on function public.cfa_release_current_user_allowed(),public.cfa_release_control_summary() to authenticated;
commit;
