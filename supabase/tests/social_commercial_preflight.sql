-- Read-only schema and activation inventory. No account or credential values.
select area,case when to_regclass(relation) is null then 'Missing' else 'Present' end as marker
from (values ('Publish attempts','public.publishing_attempts'),('Analytics evidence','public.analytics_measurements'),
 ('Billing webhooks','public.billing_webhooks'),('Wallet ledger','public.credit_ledger'),
 ('Phase 7C execution','public.ai_text_executions'),('Test plan mapping','public.billing_test_subscription_plans'),
 ('Test subscriptions','public.billing_subscriptions'),('Verified recurring cycles','public.billing_subscription_cycles')) items(area,relation);
select c.relname,c.relrowsecurity,has_table_privilege('authenticated',c.oid,'SELECT') as browser_read
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('billing_test_subscription_plans','billing_subscriptions','billing_subscription_cycles');
select table_name,column_name from information_schema.columns where table_schema='public' and
 ((table_name='publishing_attempts' and column_name='acknowledged_bytes') or
  (table_name='publishing_provider_config' and column_name='max_upload_bytes') or
  (table_name='billing_webhooks' and column_name='provider_subscription_id'));
