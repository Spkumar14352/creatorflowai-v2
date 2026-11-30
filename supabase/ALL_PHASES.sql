-- CreatorFlowAI V2: ALL SIX PHASES (fresh project only).
-- Alternative to individual migrations. Do NOT run both. Each phase commits separately.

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


-- CreatorFlowAI V2 | Phase 2: video_and_media
-- Fresh Supabase project only. Review before applying. Apply in order, once.
BEGIN;
create table public.media_assets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  name text not null,
  category text not null,
  archived_at timestamptz
);
alter table public.media_assets enable row level security;
revoke all on public.media_assets from public, anon, authenticated;
grant select, insert, update, delete on public.media_assets to service_role;
create index media_assets_brand_idx on public.media_assets(brand_id);
grant select on public.media_assets to authenticated;
create policy media_assets_read on public.media_assets for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.asset_versions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  asset_id uuid not null,
  parent_version_id uuid,
  version_no integer not null check (version_no>0),
  storage_path text not null unique,
  mime_type text not null,
  size_bytes bigint check (size_bytes>=0),
  checksum text,
  metadata jsonb not null default '{}'::jsonb,
  verified_at timestamptz,
  foreign key (brand_id, asset_id) references public.media_assets(brand_id, id),
  foreign key (brand_id, parent_version_id) references public.asset_versions(brand_id, id),
  unique (asset_id,version_no),
  check (split_part(storage_path,'/',1)=brand_id::text)
);
alter table public.asset_versions enable row level security;
revoke all on public.asset_versions from public, anon, authenticated;
grant select, insert, update, delete on public.asset_versions to service_role;
create index asset_versions_brand_idx on public.asset_versions(brand_id);
grant select on public.asset_versions to authenticated;
create policy asset_versions_read on public.asset_versions for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.project_assets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  asset_version_id uuid not null,
  purpose text not null,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, asset_version_id) references public.asset_versions(brand_id, id),
  unique (project_id,asset_version_id,purpose)
);
alter table public.project_assets enable row level security;
revoke all on public.project_assets from public, anon, authenticated;
grant select, insert, update, delete on public.project_assets to service_role;
create index project_assets_brand_idx on public.project_assets(brand_id);
grant select on public.project_assets to authenticated;
create policy project_assets_read on public.project_assets for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.blueprint_versions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  version_no integer not null check (version_no>0),
  blueprint jsonb not null,
  content_hash text not null,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  unique (project_id,version_no),
  unique (brand_id,project_id,id)
);
alter table public.blueprint_versions enable row level security;
revoke all on public.blueprint_versions from public, anon, authenticated;
grant select, insert, update, delete on public.blueprint_versions to service_role;
create index blueprint_versions_brand_idx on public.blueprint_versions(brand_id);
grant select on public.blueprint_versions to authenticated;
create policy blueprint_versions_read on public.blueprint_versions for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.scenes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  scene_key text not null,
  archived_at timestamptz,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  unique (project_id,scene_key),
  unique (brand_id,project_id,id)
);
alter table public.scenes enable row level security;
revoke all on public.scenes from public, anon, authenticated;
grant select, insert, update, delete on public.scenes to service_role;
create index scenes_brand_idx on public.scenes(brand_id);
grant select on public.scenes to authenticated;
create policy scenes_read on public.scenes for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.blueprint_scenes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  blueprint_version_id uuid not null,
  scene_id uuid not null,
  position integer not null check (position>=0),
  chapter text,
  duration_ms integer not null check (duration_ms>0),
  direction jsonb not null default '{}'::jsonb,
  foreign key (brand_id,project_id,blueprint_version_id) references public.blueprint_versions(brand_id,project_id,id),
  foreign key (brand_id,project_id,scene_id) references public.scenes(brand_id,project_id,id),
  unique (blueprint_version_id,scene_id),
  unique (blueprint_version_id,position)
);
alter table public.blueprint_scenes enable row level security;
revoke all on public.blueprint_scenes from public, anon, authenticated;
grant select, insert, update, delete on public.blueprint_scenes to service_role;
create index blueprint_scenes_brand_idx on public.blueprint_scenes(brand_id);
grant select on public.blueprint_scenes to authenticated;
create policy blueprint_scenes_read on public.blueprint_scenes for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  blueprint_version_id uuid,
  scene_id uuid,
  job_type text not null,
  model_id uuid references public.provider_models(id),
  status text not null default 'awaiting_approval' check (status in ('awaiting_approval','queued','processing','rendering','validating','completed','failed','cancel_requested','cancelled')),
  progress numeric check (progress between 0 and 100),
  output_version_id uuid,
  idempotency_key text not null unique,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, output_version_id) references public.asset_versions(brand_id, id),
  foreign key (brand_id,project_id,blueprint_version_id) references public.blueprint_versions(brand_id,project_id,id),
  foreign key (brand_id,project_id,scene_id) references public.scenes(brand_id,project_id,id),
  check (status <> 'completed' or output_version_id is not null)
);
alter table public.generation_jobs enable row level security;
revoke all on public.generation_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.generation_jobs to service_role;
create index generation_jobs_brand_idx on public.generation_jobs(brand_id);
grant select on public.generation_jobs to authenticated;
create policy generation_jobs_read on public.generation_jobs for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.job_attempts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  job_id uuid not null,
  attempt_no integer not null check (attempt_no>0),
  external_job_id text,
  state text not null,
  safe_error_code text,
  finished_at timestamptz,
  foreign key (brand_id, job_id) references public.generation_jobs(brand_id, id),
  unique (job_id,attempt_no)
);
alter table public.job_attempts enable row level security;
revoke all on public.job_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.job_attempts to service_role;
create index job_attempts_brand_idx on public.job_attempts(brand_id);
grant select on public.job_attempts to authenticated;
create policy job_attempts_read on public.job_attempts for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.job_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  job_id uuid not null,
  event_type text not null,
  safe_details jsonb not null default '{}'::jsonb,
  foreign key (brand_id, job_id) references public.generation_jobs(brand_id, id)
);
alter table public.job_events enable row level security;
revoke all on public.job_events from public, anon, authenticated;
grant select, insert, update, delete on public.job_events to service_role;
create index job_events_brand_idx on public.job_events(brand_id);
grant select on public.job_events to authenticated;
create policy job_events_read on public.job_events for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.timeline_versions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  version_no integer not null check (version_no>0),
  language text,
  raw_master_version_id uuid,
  tracks jsonb not null default '[]'::jsonb,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, raw_master_version_id) references public.asset_versions(brand_id, id),
  unique (project_id,version_no),
  unique (brand_id,project_id,id)
);
alter table public.timeline_versions enable row level security;
revoke all on public.timeline_versions from public, anon, authenticated;
grant select, insert, update, delete on public.timeline_versions to service_role;
create index timeline_versions_brand_idx on public.timeline_versions(brand_id);
grant select on public.timeline_versions to authenticated;
create policy timeline_versions_read on public.timeline_versions for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.exports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  timeline_version_id uuid,
  output_version_id uuid,
  export_type text not null,
  settings jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','queued','processing','verified','failed')),
  verified_at timestamptz,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, project_id, timeline_version_id) references public.timeline_versions(brand_id, project_id, id),
  foreign key (brand_id, output_version_id) references public.asset_versions(brand_id, id),
  check (status <> 'verified' or (verified_at is not null and output_version_id is not null))
);
alter table public.exports enable row level security;
revoke all on public.exports from public, anon, authenticated;
grant select, insert, update, delete on public.exports to service_role;
create index exports_brand_idx on public.exports(brand_id);
grant select on public.exports to authenticated;
create policy exports_read on public.exports for select to authenticated using (public.cfa_can_read_brand(brand_id));


-- Private storage. The trusted backend validates uploads and signs downloads.
-- No client write policies are installed. Paths must be <brand_uuid>/<asset_uuid>/<version>/<file>.
insert into storage.buckets(id,name,public) values ('cfa-private-media','cfa-private-media',false);
-- Clients receive only short-lived authorized signed URLs from the backend.
COMMIT;


-- CreatorFlowAI V2 | Phase 3: creative_studios_brand
-- Fresh Supabase project only. Review before applying. Apply in order, once.
BEGIN;
create table public.studio_drafts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  studio text not null check (studio in ('image','thumbnail','carousel','audio')),
  version_no integer not null check (version_no>0),
  configuration jsonb not null default '{}'::jsonb,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  unique (project_id,studio,version_no)
);
alter table public.studio_drafts enable row level security;
revoke all on public.studio_drafts from public, anon, authenticated;
grant select, insert, update, delete on public.studio_drafts to service_role;
create index studio_drafts_brand_idx on public.studio_drafts(brand_id);
grant select on public.studio_drafts to authenticated;
create policy studio_drafts_read on public.studio_drafts for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.carousel_slides (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  draft_id uuid not null,
  position integer not null check (position>=0),
  layout jsonb not null default '{}'::jsonb,
  asset_version_id uuid,
  foreign key (brand_id, draft_id) references public.studio_drafts(brand_id, id),
  foreign key (brand_id, asset_version_id) references public.asset_versions(brand_id, id),
  unique (draft_id,position)
);
alter table public.carousel_slides enable row level security;
revoke all on public.carousel_slides from public, anon, authenticated;
grant select, insert, update, delete on public.carousel_slides to service_role;
create index carousel_slides_brand_idx on public.carousel_slides(brand_id);
grant select on public.carousel_slides to authenticated;
create policy carousel_slides_read on public.carousel_slides for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.voiceover_segments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  scene_id uuid,
  language text not null,
  narration text not null,
  voice_configuration jsonb not null default '{}'::jsonb,
  output_version_id uuid,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, project_id, scene_id) references public.scenes(brand_id, project_id, id),
  foreign key (brand_id, output_version_id) references public.asset_versions(brand_id, id)
);
alter table public.voiceover_segments enable row level security;
revoke all on public.voiceover_segments from public, anon, authenticated;
grant select, insert, update, delete on public.voiceover_segments to service_role;
create index voiceover_segments_brand_idx on public.voiceover_segments(brand_id);
grant select on public.voiceover_segments to authenticated;
create policy voiceover_segments_read on public.voiceover_segments for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.pronunciation_entries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  language text not null,
  term text not null,
  pronunciation text not null,
  unique (brand_id,language,term)
);
alter table public.pronunciation_entries enable row level security;
revoke all on public.pronunciation_entries from public, anon, authenticated;
grant select, insert, update, delete on public.pronunciation_entries to service_role;
create index pronunciation_entries_brand_idx on public.pronunciation_entries(brand_id);
grant select on public.pronunciation_entries to authenticated;
create policy pronunciation_entries_read on public.pronunciation_entries for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.brand_versions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  version_no integer not null check (version_no>0),
  identity jsonb not null default '{}'::jsonb,
  voice_guidelines jsonb not null default '{}'::jsonb,
  publishing_defaults jsonb not null default '{}'::jsonb,
  unique (brand_id,version_no)
);
alter table public.brand_versions enable row level security;
revoke all on public.brand_versions from public, anon, authenticated;
grant select, insert, update, delete on public.brand_versions to service_role;
create index brand_versions_brand_idx on public.brand_versions(brand_id);
grant select on public.brand_versions to authenticated;
create policy brand_versions_read on public.brand_versions for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.brand_assets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  brand_version_id uuid not null,
  asset_version_id uuid not null,
  purpose text not null,
  foreign key (brand_id, brand_version_id) references public.brand_versions(brand_id, id),
  foreign key (brand_id, asset_version_id) references public.asset_versions(brand_id, id)
);
alter table public.brand_assets enable row level security;
revoke all on public.brand_assets from public, anon, authenticated;
grant select, insert, update, delete on public.brand_assets to service_role;
create index brand_assets_brand_idx on public.brand_assets(brand_id);
grant select on public.brand_assets to authenticated;
create policy brand_assets_read on public.brand_assets for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.brand_templates (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  name text not null,
  template_type text not null,
  configuration jsonb not null default '{}'::jsonb
);
alter table public.brand_templates enable row level security;
revoke all on public.brand_templates from public, anon, authenticated;
grant select, insert, update, delete on public.brand_templates to service_role;
create index brand_templates_brand_idx on public.brand_templates(brand_id);
grant select on public.brand_templates to authenticated;
create policy brand_templates_read on public.brand_templates for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.media_folders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  name text not null,
  parent_id uuid,
  foreign key (brand_id, parent_id) references public.media_folders(brand_id, id)
);
alter table public.media_folders enable row level security;
revoke all on public.media_folders from public, anon, authenticated;
grant select, insert, update, delete on public.media_folders to service_role;
create index media_folders_brand_idx on public.media_folders(brand_id);
grant select on public.media_folders to authenticated;
create policy media_folders_read on public.media_folders for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.media_folder_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  folder_id uuid not null,
  asset_id uuid not null,
  foreign key (brand_id, folder_id) references public.media_folders(brand_id, id),
  foreign key (brand_id, asset_id) references public.media_assets(brand_id, id),
  unique (folder_id,asset_id)
);
alter table public.media_folder_items enable row level security;
revoke all on public.media_folder_items from public, anon, authenticated;
grant select, insert, update, delete on public.media_folder_items to service_role;
create index media_folder_items_brand_idx on public.media_folder_items(brand_id);
grant select on public.media_folder_items to authenticated;
create policy media_folder_items_read on public.media_folder_items for select to authenticated using (public.cfa_can_read_brand(brand_id));
COMMIT;


-- CreatorFlowAI V2 | Phase 4: research_assistant_planner
-- Fresh Supabase project only. Review before applying. Apply in order, once.
BEGIN;
create table public.research_briefs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid,
  topic text not null,
  language text,
  recommendations jsonb not null default '{}'::jsonb,
  foreign key (brand_id, project_id) references public.projects(brand_id, id)
);
alter table public.research_briefs enable row level security;
revoke all on public.research_briefs from public, anon, authenticated;
grant select, insert, update, delete on public.research_briefs to service_role;
create index research_briefs_brand_idx on public.research_briefs(brand_id);
grant select on public.research_briefs to authenticated;
create policy research_briefs_read on public.research_briefs for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.research_sources (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  brief_id uuid not null,
  url text not null,
  title text,
  retrieved_at timestamptz,
  evidence jsonb not null default '{}'::jsonb,
  foreign key (brand_id, brief_id) references public.research_briefs(brand_id, id)
);
alter table public.research_sources enable row level security;
revoke all on public.research_sources from public, anon, authenticated;
grant select, insert, update, delete on public.research_sources to service_role;
create index research_sources_brand_idx on public.research_sources(brand_id);
grant select on public.research_sources to authenticated;
create policy research_sources_read on public.research_sources for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.seo_packages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  version_no integer not null check (version_no>0),
  content jsonb not null default '{}'::jsonb,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  unique (project_id,version_no)
);
alter table public.seo_packages enable row level security;
revoke all on public.seo_packages from public, anon, authenticated;
grant select, insert, update, delete on public.seo_packages to service_role;
create index seo_packages_brand_idx on public.seo_packages(brand_id);
grant select on public.seo_packages to authenticated;
create policy seo_packages_read on public.seo_packages for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  foreign key (brand_id, project_id) references public.projects(brand_id, id)
);
alter table public.conversations enable row level security;
revoke all on public.conversations from public, anon, authenticated;
grant select, insert, update, delete on public.conversations to service_role;
create index conversations_brand_idx on public.conversations(brand_id);
grant select on public.conversations to authenticated;
create policy conversations_read on public.conversations for select to authenticated using (public.cfa_can_read_brand(brand_id) and owner_id=(select auth.uid()));

create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  conversation_id uuid not null,
  role text not null check (role in ('user','assistant')),
  content text not null,
  foreign key (brand_id, conversation_id) references public.conversations(brand_id, id)
);
alter table public.conversation_messages enable row level security;
revoke all on public.conversation_messages from public, anon, authenticated;
grant select, insert, update, delete on public.conversation_messages to service_role;
create index conversation_messages_brand_idx on public.conversation_messages(brand_id);
grant select on public.conversation_messages to authenticated;
create policy conversation_messages_read on public.conversation_messages for select to authenticated using (public.cfa_can_read_brand(brand_id) and exists (select 1 from public.conversations c where c.id=conversation_id and c.owner_id=(select auth.uid())));

create table public.production_plans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  conversation_id uuid not null,
  project_id uuid,
  version_no integer not null check (version_no>0),
  plan jsonb not null,
  status text not null default 'draft',
  foreign key (brand_id, conversation_id) references public.conversations(brand_id, id),
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  unique (conversation_id,version_no)
);
alter table public.production_plans enable row level security;
revoke all on public.production_plans from public, anon, authenticated;
grant select, insert, update, delete on public.production_plans to service_role;
create index production_plans_brand_idx on public.production_plans(brand_id);
grant select on public.production_plans to authenticated;
create policy production_plans_read on public.production_plans for select to authenticated using (public.cfa_can_read_brand(brand_id) and exists (select 1 from public.conversations c where c.id=conversation_id and c.owner_id=(select auth.uid())));

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  name text not null,
  objective text,
  starts_on date,
  ends_on date
);
alter table public.campaigns enable row level security;
revoke all on public.campaigns from public, anon, authenticated;
grant select, insert, update, delete on public.campaigns to service_role;
create index campaigns_brand_idx on public.campaigns(brand_id);
grant select on public.campaigns to authenticated;
create policy campaigns_read on public.campaigns for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.planner_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid,
  campaign_id uuid,
  title text not null,
  platform text,
  planned_at timestamptz,
  timezone text not null default 'UTC',
  status text not null default 'idea' check (status in ('idea','planned','draft','review_required','approved','scheduled','published','failed')),
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, campaign_id) references public.campaigns(brand_id, id)
);
alter table public.planner_items enable row level security;
revoke all on public.planner_items from public, anon, authenticated;
grant select, insert, update, delete on public.planner_items to service_role;
create index planner_items_brand_idx on public.planner_items(brand_id);
grant select on public.planner_items to authenticated;
create policy planner_items_read on public.planner_items for select to authenticated using (public.cfa_can_read_brand(brand_id));
COMMIT;


-- CreatorFlowAI V2 | Phase 5: approvals_agents_publishing_analytics
-- Fresh Supabase project only. Review before applying. Apply in order, once.
BEGIN;
create table public.review_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  export_id uuid not null,
  requested_by uuid references auth.users(id) on delete set null,
  checklist jsonb not null default '{}'::jsonb,
  foreign key (brand_id, export_id) references public.exports(brand_id, id),
  unique (brand_id,export_id,id)
);
alter table public.review_requests enable row level security;
revoke all on public.review_requests from public, anon, authenticated;
grant select, insert, update, delete on public.review_requests to service_role;
create index review_requests_brand_idx on public.review_requests(brand_id);
grant select on public.review_requests to authenticated;
create policy review_requests_read on public.review_requests for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.review_decisions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  request_id uuid not null,
  export_id uuid not null,
  reviewer_id uuid references auth.users(id) on delete set null,
  decision text not null check (decision in ('approved','rejected','changes_requested','revoked')),
  file_checksum text not null,
  feedback text,
  foreign key (brand_id,export_id,request_id) references public.review_requests(brand_id,export_id,id),
  unique (brand_id,export_id,id)
);
alter table public.review_decisions enable row level security;
revoke all on public.review_decisions from public, anon, authenticated;
grant select, insert, update, delete on public.review_decisions to service_role;
create index review_decisions_brand_idx on public.review_decisions(brand_id);
grant select on public.review_decisions to authenticated;
create policy review_decisions_read on public.review_decisions for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  platform text not null check (platform in ('youtube','instagram','facebook','tiktok','linkedin')),
  external_account_id text not null,
  display_name text,
  connection_state text not null default 'unverified',
  verified_at timestamptz,
  unique (brand_id,platform,external_account_id)
);
alter table public.social_accounts enable row level security;
revoke all on public.social_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.social_accounts to service_role;
create index social_accounts_brand_idx on public.social_accounts(brand_id);
grant select on public.social_accounts to authenticated;
create policy social_accounts_read on public.social_accounts for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.social_credentials_refs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  social_account_id uuid not null unique references public.social_accounts(id),
  secret_ref text not null
);
alter table public.social_credentials_refs enable row level security;
revoke all on public.social_credentials_refs from public, anon, authenticated;
grant select, insert, update, delete on public.social_credentials_refs to service_role;

create table public.publishing_jobs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  export_id uuid not null,
  approval_id uuid not null,
  social_account_id uuid not null,
  planner_item_id uuid,
  caption text,
  metadata jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz,
  status text not null default 'draft' check (status in ('draft','scheduled','uploading','processing','published','failed','cancelled')),
  external_post_id text,
  platform_confirmed_at timestamptz,
  idempotency_key text not null unique,
  foreign key (brand_id, export_id) references public.exports(brand_id, id),
  foreign key (brand_id, social_account_id) references public.social_accounts(brand_id, id),
  foreign key (brand_id, planner_item_id) references public.planner_items(brand_id, id),
  foreign key (brand_id,export_id,approval_id) references public.review_decisions(brand_id,export_id,id),
  check (status <> 'published' or (external_post_id is not null and platform_confirmed_at is not null))
);
alter table public.publishing_jobs enable row level security;
revoke all on public.publishing_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.publishing_jobs to service_role;
create index publishing_jobs_brand_idx on public.publishing_jobs(brand_id);
grant select on public.publishing_jobs to authenticated;
create policy publishing_jobs_read on public.publishing_jobs for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.publishing_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  publishing_job_id uuid not null,
  event_type text not null,
  safe_details jsonb not null default '{}'::jsonb,
  foreign key (brand_id, publishing_job_id) references public.publishing_jobs(brand_id, id)
);
alter table public.publishing_events enable row level security;
revoke all on public.publishing_events from public, anon, authenticated;
grant select, insert, update, delete on public.publishing_events to service_role;
create index publishing_events_brand_idx on public.publishing_events(brand_id);
grant select on public.publishing_events to authenticated;
create policy publishing_events_read on public.publishing_events for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.analytics_measurements (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  publishing_job_id uuid not null,
  metric text not null,
  value numeric not null,
  unit text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  source text not null,
  retrieved_at timestamptz not null,
  foreign key (brand_id, publishing_job_id) references public.publishing_jobs(brand_id, id),
  check (period_end>period_start),
  unique (publishing_job_id,metric,period_start,period_end,source)
);
alter table public.analytics_measurements enable row level security;
revoke all on public.analytics_measurements from public, anon, authenticated;
grant select, insert, update, delete on public.analytics_measurements to service_role;
create index analytics_measurements_brand_idx on public.analytics_measurements(brand_id);
grant select on public.analytics_measurements to authenticated;
create policy analytics_measurements_read on public.analytics_measurements for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.agent_configurations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  agent_role text not null,
  enabled boolean not null default false,
  permissions jsonb not null default '{}'::jsonb,
  unique (brand_id,agent_role)
);
alter table public.agent_configurations enable row level security;
revoke all on public.agent_configurations from public, anon, authenticated;
grant select, insert, update, delete on public.agent_configurations to service_role;
create index agent_configurations_brand_idx on public.agent_configurations(brand_id);
grant select on public.agent_configurations to authenticated;
create policy agent_configurations_read on public.agent_configurations for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  project_id uuid not null,
  blueprint_version_id uuid,
  state text not null default 'draft',
  plan jsonb not null default '{}'::jsonb,
  foreign key (brand_id, project_id) references public.projects(brand_id, id),
  foreign key (brand_id, project_id, blueprint_version_id) references public.blueprint_versions(brand_id, project_id, id)
);
alter table public.workflow_runs enable row level security;
revoke all on public.workflow_runs from public, anon, authenticated;
grant select, insert, update, delete on public.workflow_runs to service_role;
create index workflow_runs_brand_idx on public.workflow_runs(brand_id);
grant select on public.workflow_runs to authenticated;
create policy workflow_runs_read on public.workflow_runs for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  workflow_id uuid not null,
  agent_id uuid not null,
  job_id uuid,
  state text not null default 'draft',
  task_spec jsonb not null default '{}'::jsonb,
  foreign key (brand_id, workflow_id) references public.workflow_runs(brand_id, id),
  foreign key (brand_id, agent_id) references public.agent_configurations(brand_id, id),
  foreign key (brand_id, job_id) references public.generation_jobs(brand_id, id)
);
alter table public.agent_tasks enable row level security;
revoke all on public.agent_tasks from public, anon, authenticated;
grant select, insert, update, delete on public.agent_tasks to service_role;
create index agent_tasks_brand_idx on public.agent_tasks(brand_id);
grant select on public.agent_tasks to authenticated;
create policy agent_tasks_read on public.agent_tasks for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.task_dependencies (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  task_id uuid not null,
  depends_on_task_id uuid not null,
  foreign key (brand_id, task_id) references public.agent_tasks(brand_id, id),
  foreign key (brand_id, depends_on_task_id) references public.agent_tasks(brand_id, id),
  check (task_id<>depends_on_task_id),
  unique (task_id,depends_on_task_id)
);
alter table public.task_dependencies enable row level security;
revoke all on public.task_dependencies from public, anon, authenticated;
grant select, insert, update, delete on public.task_dependencies to service_role;
create index task_dependencies_brand_idx on public.task_dependencies(brand_id);
grant select on public.task_dependencies to authenticated;
create policy task_dependencies_read on public.task_dependencies for select to authenticated using (public.cfa_can_read_brand(brand_id));

create table public.workflow_checkpoints (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  brand_id uuid not null references public.brands(id),
  unique (brand_id, id),
  workflow_id uuid not null,
  checkpoint_type text not null,
  artifact_hash text not null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  foreign key (brand_id, workflow_id) references public.workflow_runs(brand_id, id)
);
alter table public.workflow_checkpoints enable row level security;
revoke all on public.workflow_checkpoints from public, anon, authenticated;
grant select, insert, update, delete on public.workflow_checkpoints to service_role;
create index workflow_checkpoints_brand_idx on public.workflow_checkpoints(brand_id);
grant select on public.workflow_checkpoints to authenticated;
create policy workflow_checkpoints_read on public.workflow_checkpoints for select to authenticated using (public.cfa_can_read_brand(brand_id));
COMMIT;


-- CreatorFlowAI V2 | Phase 6: billing_settings_admin
-- Fresh Supabase project only. Review before applying. Apply in order, once.
BEGIN;
create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  plan_key text not null unique,
  display_name text not null,
  entitlements jsonb not null default '{}'::jsonb,
  enabled boolean not null default false
);
alter table public.subscription_plans enable row level security;
revoke all on public.subscription_plans from public, anon, authenticated;
grant select, insert, update, delete on public.subscription_plans to service_role;

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id),
  plan_id uuid not null references public.subscription_plans(id),
  external_subscription_id text unique,
  status text not null,
  period_end timestamptz
);
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.subscriptions to service_role;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id),
  provider text not null,
  external_payment_id text not null,
  amount_minor bigint not null check (amount_minor>=0),
  currency text not null check (char_length(currency)=3),
  status text not null,
  verified_at timestamptz,
  unique (provider,external_payment_id)
);
alter table public.payments enable row level security;
revoke all on public.payments from public, anon, authenticated;
grant select, insert, update, delete on public.payments to service_role;

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  payment_id uuid not null references public.payments(id),
  external_invoice_id text not null unique,
  private_storage_path text,
  verified_at timestamptz
);
alter table public.invoices enable row level security;
revoke all on public.invoices from public, anon, authenticated;
grant select, insert, update, delete on public.invoices to service_role;

create table public.platform_admins (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('super_admin','operations','billing','technical','support','release','auditor')),
  unique (user_id,role)
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from public, anon, authenticated;
grant select, insert, update, delete on public.platform_admins to service_role;

create table public.feature_flags (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  flag_key text not null,
  environment text not null check (environment in ('preview','production')),
  scope_key text not null default 'global',
  enabled boolean not null default false,
  configuration jsonb not null default '{}'::jsonb,
  unique (flag_key,environment,scope_key)
);
alter table public.feature_flags enable row level security;
revoke all on public.feature_flags from public, anon, authenticated;
grant select, insert, update, delete on public.feature_flags to service_role;

create table public.feature_readiness (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  module_key text not null,
  environment text not null,
  status text not null default 'unverified' check (status in ('implemented','beta','in_development','proposed','unavailable','unverified')),
  evidence jsonb not null default '{}'::jsonb,
  verified_at timestamptz,
  unique (module_key,environment)
);
alter table public.feature_readiness enable row level security;
revoke all on public.feature_readiness from public, anon, authenticated;
grant select, insert, update, delete on public.feature_readiness to service_role;

create table public.service_health_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  service_key text not null,
  environment text not null,
  status text not null check (status in ('healthy','degraded','unavailable','maintenance','unknown')),
  latency_ms numeric check (latency_ms>=0),
  observed_at timestamptz not null
);
alter table public.service_health_events enable row level security;
revoke all on public.service_health_events from public, anon, authenticated;
grant select, insert, update, delete on public.service_health_events to service_role;

create table public.error_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  service_key text not null,
  severity text not null,
  correlation_id text,
  redacted_summary text not null
);
alter table public.error_events enable row level security;
revoke all on public.error_events from public, anon, authenticated;
grant select, insert, update, delete on public.error_events to service_role;

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id),
  opened_by uuid references auth.users(id) on delete set null,
  subject text not null,
  status text not null default 'open',
  priority text not null default 'normal'
);
alter table public.support_tickets enable row level security;
revoke all on public.support_tickets from public, anon, authenticated;
grant select, insert, update, delete on public.support_tickets to service_role;

create table public.admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  reason text,
  outcome text not null,
  redacted_details jsonb not null default '{}'::jsonb
);
alter table public.admin_audit_events enable row level security;
revoke all on public.admin_audit_events from public, anon, authenticated;
grant select, insert, update, delete on public.admin_audit_events to service_role;

revoke update, delete on public.admin_audit_events from service_role;
revoke update, delete on public.credit_ledger from service_role;
COMMIT;
