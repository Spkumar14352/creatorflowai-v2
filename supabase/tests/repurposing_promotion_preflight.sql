-- Read-only. Inspect the intended dedicated V2 staging project first.
select to_regprocedure('public.cfa_factory_coordinate_due()') as phase_8d2,
       to_regprocedure('public.cfa_studio_queue_variant(uuid,uuid,text,boolean)') as variant_queue,
       to_regprocedure('public.cfa_product_import(uuid,jsonb)') as product_import,
       to_regprocedure('public.cfa_studio_prepare_marketing(uuid,uuid)') as campaign_marketing;
select relname,relrowsecurity,has_table_privilege('anon',oid,'SELECT') as anonymous_select
from pg_class where relnamespace='public'::regnamespace and relname in (
 'studio_variant_plans','studio_variant_reviews','studio_variant_exports','studio_product_revisions',
 'studio_transcript_revisions','studio_campaign_workflows','studio_campaign_marketing');
select id,enabled from public.media_render_profiles where id in ('portrait-720','landscape-720','square-720');
