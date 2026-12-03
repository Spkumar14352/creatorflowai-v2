-- Read-only. Run in the intended V2 staging project before manual migration.
select to_regprocedure('public.cfa_factory_prepare_scenes(uuid,uuid,uuid,jsonb,uuid,text,text,uuid,uuid)') as phase_8c2,
       to_regprocedure('public.cfa_factory_coordinate_due()') as coordinator,
       to_regprocedure('public.cfa_factory_intelligence(uuid,uuid,date)') as content_intelligence,
       to_regclass('public.factory_automation_policies') as policy_history,
       to_regclass('public.factory_automation_runs') as occurrence_lifecycle;
select relname,relrowsecurity,has_table_privilege('anon',oid,'SELECT') as anonymous_select
from pg_class where relnamespace='public'::regnamespace and relname in
 ('factory_automation_policies','factory_automation_runs','factory_automation_exports','factory_analytics_topics');
