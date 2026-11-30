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
