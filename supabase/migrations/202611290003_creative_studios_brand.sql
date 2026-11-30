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
