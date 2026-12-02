-- Read only. Run in CreatorFlowAI V2 staging before and after installing Phase 6A.
select current_database(),current_user;
select to_regclass('public.credit_accounts') as wallets,
       to_regclass('public.credit_ledger') as existing_ledger,
       to_regclass('public.production_reservations') as reservation_registry,
       to_regclass('public.pricing_rates') as existing_rates,
       to_regclass('public.workspace_members') as workspace_membership,
       to_regprocedure('public.cfa_analytics_claim()') as phase_5d,
       to_regprocedure('public.cfa_billing_claim_event()') as phase_6a,
       to_regclass('public.billing_test_workspaces') as test_entitlement;
select grantee,table_name,privilege_type
from information_schema.role_table_grants
where table_schema='public'
  and table_name in ('credit_ledger','billing_orders','billing_refunds','billing_webhooks','billing_test_config')
  and grantee in ('anon','authenticated','service_role')
order by table_name,grantee,privilege_type;
