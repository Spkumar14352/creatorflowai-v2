-- Read only. Run for CreatorFlowAI V2 staging before and after the migration.
select current_database(),current_user;
select to_regclass('public.profiles') as profiles,
  to_regclass('public.user_preferences') as preferences,
  to_regclass('public.workspace_members') as workspace_roles,
  to_regclass('public.brand_members') as brand_roles,
  to_regclass('public.billing_orders') as billing,
  to_regclass('public.provider_models') as provider_models,
  to_regprocedure('public.cfa_billing_claim_event()') as phase_6a,
  to_regprocedure('public.cfa_settings_snapshot(uuid)') as phase_6b,
  to_regclass('public.notification_events') as notification_events;
select grantee,table_name,privilege_type
from information_schema.role_table_grants where table_schema='public'
  and table_name in ('ai_credentials','settings_audit','settings_data_requests','notification_events','notification_reads')
  and grantee in ('anon','authenticated','service_role')
order by table_name,grantee,privilege_type;
