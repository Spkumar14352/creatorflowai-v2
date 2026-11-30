-- CreatorFlowAI V2 | Phase 1: foundation
-- Fresh Supabase project only. Review before applying. Apply in order, once.
BEGIN;
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text,
  avatar_path text
);
alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select, insert, update, delete on public.profiles to service_role;
grant select on public.profiles to authenticated;
create policy profiles_read on public.profiles for select to authenticated using (user_id = (select auth.uid()));

create table public.user_preferences (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  appearance text not null default 'system' check (appearance in ('system','light','dark')),
  interface_language text not null default 'en',
  content_language text not null default 'en',
  timezone text not null default 'UTC',
  preferences jsonb not null default '{}'::jsonb
);
alter table public.user_preferences enable row level security;
revoke all on public.user_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.user_preferences to service_role;
grant select on public.user_preferences to authenticated;
create policy user_preferences_read on public.user_preferences for select to authenticated using (user_id = (select auth.uid()));

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  created_by uuid references auth.users(id) on delete set null
);
alter table public.workspaces enable row level security;
revoke all on public.workspaces from public, anon, authenticated;
grant select, insert, update, delete on public.workspaces to service_role;

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','manager','creator','reviewer','publisher','viewer','billing')),
  unique (workspace_id,user_id)
);
alter table public.workspace_members enable row level security;
revoke all on public.workspace_members from public, anon, authenticated;
grant select, insert, update, delete on public.workspace_members to service_role;

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id),
  name text not null,
  archived_at timestamptz,
  unique (workspace_id,id)
);
alter table public.brands enable row level security;
revoke all on public.brands from public, anon, authenticated;
grant select, insert, update, delete on public.brands to service_role;

create table public.brand_members (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null,
  brand_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('manager','creator','reviewer','publisher','viewer')),
  foreign key (workspace_id,brand_id) references public.brands(workspace_id,id),
  foreign key (workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade,
  unique (brand_id,user_id)
);
alter table public.brand_members enable row level security;
revoke all on public.brand_members from public, anon, authenticated;
grant select, insert, update, delete on public.brand_members to service_role;


-- Security-definer helpers have fixed search paths and derive identity from Auth.
create function public.cfa_can_read_workspace(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.workspace_members wm
  where wm.workspace_id=target and wm.user_id=(select auth.uid()));
$$;
create function public.cfa_can_read_brand(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.brand_members bm
  join public.workspace_members wm on wm.workspace_id=bm.workspace_id and wm.user_id=bm.user_id
  where bm.brand_id=target and bm.user_id=(select auth.uid()));
$$;
revoke all on function public.cfa_can_read_workspace(uuid) from public, anon, authenticated;
revoke all on function public.cfa_can_read_brand(uuid) from public, anon, authenticated;
grant execute on function public.cfa_can_read_workspace(uuid), public.cfa_can_read_brand(uuid) to authenticated, service_role;
grant select on public.workspaces,public.brands to authenticated;
create policy workspaces_read on public.workspaces for select to authenticated using (public.cfa_can_read_workspace(id));
create policy brands_read on public.brands for select to authenticated using (public.cfa_can_read_brand(id));
-- Membership changes and workspace provisioning are backend-only.
create table public.project_folders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  name text not null,
  parent_id uuid,
  foreign key (brand_id, parent_id) references public.project_folders(brand_id, id)
);
alter table public.project_folders enable row level security;
revoke all on public.project_folders from public, anon, authenticated;
grant select, insert, update, delete on public.project_folders to service_role;
create index project_folders_brand_idx on public.project_folders(brand_id);
grant select on public.project_folders to authenticated;
create policy project_folders_read on public.project_folders for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  name text not null,
  folder_id uuid,
  content_type text not null,
  status text not null default 'draft' check (status in ('draft','generating','editing','rendering','review_required','approved','scheduled','published','failed')),
  brief jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  archived_at timestamptz,
  foreign key (brand_id, folder_id) references public.project_folders(brand_id, id)
);
alter table public.projects enable row level security;
revoke all on public.projects from public, anon, authenticated;
grant select, insert, update, delete on public.projects to service_role;
create index projects_brand_idx on public.projects(brand_id);
grant select on public.projects to authenticated;
create policy projects_read on public.projects for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.project_favorites (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  unique (project_id,user_id)
);
alter table public.project_favorites enable row level security;
revoke all on public.project_favorites from public, anon, authenticated;
grant select, insert, update, delete on public.project_favorites to service_role;
create index project_favorites_brand_idx on public.project_favorites(brand_id);
grant select on public.project_favorites to authenticated;
create policy project_favorites_read on public.project_favorites for select to authenticated using (public.cfa_can_read_brand(brand_id) and user_id=(select auth.uid()));

create table public.credit_accounts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null unique references public.workspaces(id),
  currency_unit text not null default 'credit'
);
alter table public.credit_accounts enable row level security;
revoke all on public.credit_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.credit_accounts to service_role;

create table public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  account_id uuid not null references public.credit_accounts(id),
  event_type text not null check (event_type in ('grant','purchase','reserve','settle','release','adjust','refund')),
  available_delta numeric(20,6) not null,
  reserved_delta numeric(20,6) not null,
  idempotency_key text not null unique,
  reference_id text,
  reason text
);
alter table public.credit_ledger enable row level security;
revoke all on public.credit_ledger from public, anon, authenticated;
grant select, insert, update, delete on public.credit_ledger to service_role;

create table public.provider_models (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  provider text not null,
  model_key text not null,
  capability text not null,
  verified_at timestamptz,
  enabled boolean not null default false,
  capabilities jsonb not null default '{}'::jsonb,
  unique (provider,model_key)
);
alter table public.provider_models enable row level security;
revoke all on public.provider_models from public, anon, authenticated;
grant select, insert, update, delete on public.provider_models to service_role;

create table public.pricing_rates (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  model_id uuid not null references public.provider_models(id),
  rate numeric(20,6) not null check (rate>=0),
  unit text not null,
  verified_at timestamptz not null,
  valid_from timestamptz not null,
  valid_until timestamptz,
  check (valid_until is null or valid_until>valid_from)
);
alter table public.pricing_rates enable row level security;
revoke all on public.pricing_rates from public, anon, authenticated;
grant select, insert, update, delete on public.pricing_rates to service_role;
revoke update, delete on public.credit_ledger from service_role;
COMMIT;
