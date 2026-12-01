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
