-- Read-only. Audit metadata only. No credentials or customer records are returned.
select current_database(),current_user;
select table_name,grantee,privilege_type from information_schema.role_table_grants
 where table_schema='public' and grantee in ('authenticated','anon','service_role')
 and table_name in ('credit_ledger','admin_audit_events','ai_credentials','social_credentials_refs','workspace_invitations','workspace_spend_limits','support_messages')
 order by table_name,grantee,privilege_type;
select p.proname, p.prosecdef as security_definer, p.proconfig as function_configuration,
 has_function_privilege('anon',p.oid,'EXECUTE') as anonymous_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as browser_execute
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname like 'cfa_%'
 order by p.proname;
select c.relname,c.relrowsecurity,
  (select count(*) from pg_policy p where p.polrelid=c.oid) as policies
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','p') order by c.relname;
select c.relname,t.tgname,t.tgenabled from pg_trigger t join pg_class c on c.oid=t.tgrelid
 where t.tgname='cfa_enforce_spend_limits' and not t.tgisinternal;
select c.relname,a.attname,format_type(a.atttypid,a.atttypmod) as field_type,a.attnotnull
 from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and a.attnum>0 and not a.attisdropped
 and c.relname in ('workspace_invitations','workspace_spend_limits','production_reservations')
 order by c.relname,a.attnum;
select c.relname,k.conname,k.contype,k.convalidated,pg_get_constraintdef(k.oid) as definition
 from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('workspace_invitations','workspace_spend_limits','production_reservations')
 order by c.relname,k.conname;
select tablename,indexname,indexdef from pg_indexes
 where schemaname='public' and tablename in ('workspace_invitations','workspace_spend_limits','production_reservations')
 order by tablename,indexname;
