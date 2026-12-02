-- Read-only. Run in the intended staging SQL Editor after checking production_preflight.sql.
select public.cfa_release_identity() as database_release_identity;

select n.nspname, c.relname, c.relrowsecurity as rls_enabled,
       has_table_privilege('anon',c.oid,'SELECT') as anonymous_read,
       has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_read
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('release_controls','release_beta_testers')
order by c.relname;

select coalesce(d.datname, 'all databases') as scope, setting
from pg_db_role_setting s join pg_roles r on r.oid=s.setrole
left join pg_database d on d.oid=s.setdatabase
cross join lateral unnest(s.setconfig) setting
where r.rolname='authenticator' and setting like 'pgrst.db_pre_request=%'
  and (s.setdatabase=0 or d.datname=current_database());

select id, not public as private from storage.buckets where id='cfa-private-media';
