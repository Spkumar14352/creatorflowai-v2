-- Read only. Run in V2 staging before and after applying Phase 6C.
select current_database(),current_user;
select to_regclass('public.platform_admins') as prior_admin_registry,
       to_regclass('public.admin_audit_events') as prior_audit_registry,
       to_regclass('public.support_tickets') as prior_support_registry,
       to_regclass('public.feature_flags') as prior_flag_registry,
       to_regclass('public.credit_ledger') as credit_ledger,
       to_regclass('public.billing_orders') as billing,
       to_regclass('public.ai_credentials') as credential_vault,
       to_regprocedure('public.cfa_settings_snapshot(uuid)') as phase_6b,
       to_regprocedure('public.cfa_platform_access()') as phase_6c;
select grantee,table_name,privilege_type
from information_schema.role_table_grants
where table_schema='public'
  and table_name in ('platform_admins','admin_audit_events','support_messages','platform_worker_registry','ai_credentials','platform_credit_requests')
  and grantee in ('anon','authenticated','service_role')
order by table_name,grantee,privilege_type;
