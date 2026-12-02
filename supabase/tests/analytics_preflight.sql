-- Read-only. Run in CreatorFlowAI V2 staging before and after the migration.
select current_database(),current_user;
select to_regclass('public.analytics_measurements') as measurement_registry,
       to_regclass('public.social_credentials_refs') as credential_registry,
       to_regprocedure('public.cfa_publishing_role(uuid,uuid)') as publishing_authorization,
       to_regprocedure('public.cfa_claim_publishing(uuid)') as publishing_worker,
       to_regprocedure('public.cfa_agent_claim()') as existing_agent_worker,
       to_regprocedure('public.cfa_analytics_claim()') as analytics_worker,
       to_regclass('public.analytics_snapshots') as analytics_snapshots;
select table_name,column_name
from information_schema.columns
where table_schema='public'
  and (table_name,column_name) in (('social_accounts','scopes'),('publishing_jobs','platform_confirmed_at'),
    ('agent_tasks','artifact_hash'),('analytics_measurements','sync_job_id'));
select table_name,grantee,privilege_type
from information_schema.role_table_grants
where table_schema='public'
  and table_name in ('analytics_measurements','analytics_sync_jobs','analytics_snapshots')
  and grantee in ('authenticated','service_role','anon')
order by table_name,grantee,privilege_type;
