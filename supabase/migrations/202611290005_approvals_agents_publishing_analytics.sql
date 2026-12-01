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
