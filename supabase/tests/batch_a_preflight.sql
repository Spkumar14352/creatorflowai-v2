-- Read-only V2 staging preflight. Run before applying Batch A.
select relation, to_regclass(relation) is not null as installed
from unnest(array[
  'public.brands','public.workspace_members','public.brand_members','public.projects',
  'public.blueprint_versions','public.blueprint_scenes','public.generation_jobs',
  'public.job_attempts','public.job_events','public.timeline_versions','public.exports',
  'public.asset_versions','public.credit_accounts','public.credit_ledger','public.provider_models',
  'public.pricing_rates','public.production_reservations'
]) as expected(relation);

select id, public from storage.buckets where id = 'cfa-private-media';

select proname, pg_get_function_identity_arguments(oid) as arguments
from pg_proc where pronamespace = 'public'::regnamespace
  and proname in ('cfa_save_blueprint','cfa_save_timeline','cfa_ingest_media','cfa_submit_scene');
