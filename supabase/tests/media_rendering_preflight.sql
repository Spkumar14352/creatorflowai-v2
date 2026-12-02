-- Read-only staging inventory.
select label,case when to_regclass(relation) is not null then 'Present' else 'Missing' end as state
from (values ('Versioned media','public.asset_versions'),('Timeline revisions','public.timeline_versions'),
 ('Exports','public.exports'),('Phase 7A security','public.workspace_spend_limits'),
 ('Authorized profiles','public.media_render_profiles'),('Render plans','public.render_plans'),
 ('Render execution','public.render_execution'),('Upload policy','public.media_upload_policies'),
 ('Upload sessions','public.media_upload_sessions')) as required(label,relation)
order by label;
select id,public,to_jsonb(bucket)->>'file_size_limit' as file_size_limit
 from storage.buckets bucket where id='cfa-private-media';
select n.nspname,c.relname,c.relrowsecurity,has_table_privilege('authenticated',c.oid,'SELECT') as direct_browser_read
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('media_render_profiles','render_plans','render_execution','media_upload_policies','media_upload_sessions');
