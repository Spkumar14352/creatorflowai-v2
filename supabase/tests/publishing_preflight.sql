-- Read-only. Run in the target V2 SQL Editor before and after applying Phase 5B.
select current_database(), current_user;
select to_regclass('public.publishing_jobs') as publishing_jobs,
       to_regclass('public.social_credentials_refs') as credentials_registry,
       to_regclass('public.planner_items') as planner,
       to_regprocedure('public.cfa_review_decide(uuid,uuid,uuid,text,jsonb,text)') as exact_reviews,
       to_regprocedure('public.cfa_claim_publishing(uuid)') as phase_5b_worker;
select table_name, column_name
from information_schema.columns
where table_schema = 'public' and (table_name, column_name) in (
  ('review_requests','reviewed_metadata'), ('asset_versions','checksum'),
  ('exports','output_version_id'), ('publishing_jobs','authorized_by')
)
order by table_name, column_name;
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon','authenticated','service_role')
  and table_name in ('publishing_jobs','publishing_events','social_accounts','social_credentials_refs',
    'social_oauth_states','publishing_attempts','publishing_provider_config')
order by table_name, grantee, privilege_type;
