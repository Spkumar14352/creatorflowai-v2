-- Read-only. Run against the intended V2 environment with catalog visibility.
select c.relname,c.relrowsecurity,
  has_table_privilege('authenticated',c.oid,'SELECT') as direct_browser_reads
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in
 ('worker_scheduler_slots','ai_credentials','ai_local_workers','render_execution','publishing_attempts','billing_subscriptions');
select p.proname,p.prosecdef,p.proconfig,
 has_function_privilege('anon',p.oid,'EXECUTE') as anonymous,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
 has_function_privilege('service_role',p.oid,'EXECUTE') as service_role
from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
 and p.proname in ('cfa_scheduler_acquire','cfa_scheduler_finish','cfa_scheduler_status','cfa_release_observations','cfa_extended_render_ingest','cfa_extended_render_heartbeat');
select id,public from storage.buckets where id='cfa-private-media';
select id,enabled from public.media_render_profiles where id='landscape-1080-5m';
