# Batch 4A Research and SEO

Batch 4A adds a Research & SEO route to the brand navigation and a project-specific route. AI Video, Documentary, Thumbnail and Carousel studios link to that project's saved research. These links open the exact project scope. They do not edit studio inputs or submit production work.

The editor saves research notes, ordered citations and optional SEO metadata as one immutable revision. Each SEO package points to a specific research revision and a project, and can be exported as JSON. New research revisions leave earlier packages and citations intact. User-entered keyword and competitor fields are editorial notes. Wikimedia discovery returns citations and a time of retrieval, with no search-volume, trend, or performance claims. Saved citations are editable evidence and their recorded timestamps are not independent verification of their claims.

## Read-only staging check

The original combined SQL contains the Phase 4 tables. Its standalone Phase 4 transaction is unchanged in [202611290004_research_assistant_planner.sql](../supabase/migrations/202611290004_research_assistant_planner.sql). Use this read-only query in the V2 staging SQL Editor before considering any migration.

```sql
select name, to_regclass('public.' || name) is not null as installed
from unnest(array['research_briefs','research_sources','seo_packages','conversations',
  'conversation_messages','production_plans','campaigns','planner_items','production_reservations']) as tables(name);

select sig, to_regprocedure(sig) is not null as installed
from unnest(array[
  'public.cfa_submit_scene(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid)',
  'public.cfa_export_raw_master(uuid,uuid,uuid)',
  'public.cfa_request_timeline_render(uuid,uuid,uuid)',
  'public.cfa_creative_writer(uuid,boolean)',
  'public.cfa_submit_creative(uuid,uuid,uuid,uuid,numeric,uuid)',
  'public.cfa_save_research(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)'
]) as procedures(sig);

select column_name from information_schema.columns
where table_schema='public' and table_name='research_briefs'
and column_name in ('series_id','version_no');
```

The first three functions are Batch A markers. The next two are Batch B markers. Research writes require the shared Batch B role helper. The last function and both columns are Batch 4A markers. For a partial installation, investigate existing schema and the [Batch B setup](BATCH_B.md) and [Batch A setup](BATCH_A.md) before applying missing migrations. Research keywords and intent are stored as editorial notes. The supplied file creates no keyword-volume dataset. Conversations are owner-scoped in the supplied schema, and planner records are brand-scoped. Assistant and planner app workflows belong to later batches.

If the combined script succeeded and the Phase 4 baseline tables exist, skip the original standalone Phase 4 file. Once prerequisites are present, review and run only [202612010001_phase_4_research_versions.sql](../supabase/migrations/202612010001_phase_4_research_versions.sql) once through SQL Editor, if not installed. Application and CI do not apply SQL. Authenticated writers use a role-checked RPC with validation; direct writes remain blocked. The database atomically links the research version, citation order, exact SEO package, and project. The staging endpoint could not be reached from this cloud workspace.

## Optional Wikimedia discovery

Use the existing browser environment variables. No browser keys or paid research subscriptions are added. For the optional `research-sources` Edge Function:

1. Set the existing server-side `CFA_STUDIO_ORIGINS` to the exact authorized app origins.
2. Set `CFA_WIKIMEDIA_USER_AGENT` to an identifying Wikimedia-compliant value such as `CreatorFlowAI/1.0 (CONTACT_URL_OR_EMAIL)`. Configure this only if you want submitted search terms sent to Wikimedia. No brand or project metadata is sent. The handler selects only the English, Telugu, or Hindi Wikipedia endpoint. Source links added by the user are never fetched by the server.
3. Deploy from the checkout with `supabase functions deploy research-sources --project-ref YOUR_V2_STAGING_REF`. Hosted Supabase supplies the project URL and anon key. Before provider access the function checks the user's Auth token and the requested brand membership. No service role is needed.

Without deployment and opt-in, discovery reports unavailable. Manually adding citations and saving and exporting research works after the migration independently of discovery.

## Staging acceptance checks

- Use a manager or creator account to attach source URLs, save a brief, reload it, edit a second revision, and confirm its original citation text and order remain intact.
- Save a multilingual SEO package linked to an active project and inspect the downloaded JSON for the exact research version ID, SEO revision, language, and citations.
- Use an unrelated tenant and a viewer to verify read isolation, write denial, and rejection of links to external brand projects.
- With discovery deployed, verify that returned links and timestamps match observed results and that denied callers cause no upstream request.

Search-volume, competition, trend, and performance providers, AI-generated recommendations or drafts, assistant handoffs and Content Planner remain pending. No publishing or paid provider action is available from Research & SEO.
