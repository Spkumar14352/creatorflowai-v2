-- Read-only. Run on dedicated V2 staging. Before installation the 8C objects should be missing.
select to_regclass('public.factory_episodes') as phase_8_episodes,
       to_regclass('public.factory_production_policy') as workspace_gate,
       to_regclass('public.factory_production_plans') as immutable_plans,
       to_regclass('public.factory_production_reviews') as review_history,
       to_regclass('public.factory_production_attempts') as render_attempts,
       to_regprocedure('public.cfa_factory_queue_production(uuid,uuid,text,boolean)') as queue_rpc,
       to_regprocedure('public.cfa_profile_render_claim(text[])') as render_claim;

select relname as relation, relrowsecurity as rls,
       has_table_privilege('anon',oid,'SELECT') as anon_select
from pg_class where relnamespace='public'::regnamespace and relname in (
 'factory_production_policy','factory_production_plans','factory_production_reviews','factory_production_attempts');
select id,enabled from public.media_render_profiles where id in ('portrait-720','landscape-720','square-720');
