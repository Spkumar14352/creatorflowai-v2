-- Read-only. Run first in the dedicated V2 staging project.
select to_regprocedure('public.cfa_factory_queue_production(uuid,uuid,text,boolean)') as phase_8c_queue,
       to_regprocedure('public.cfa_factory_prepare_scenes(uuid,uuid,uuid,jsonb,uuid,text,text,uuid,uuid)') as scene_assembly,
       to_regprocedure('public.cfa_factory_text_status(uuid,uuid)') as text_status,
       to_regprocedure('public.cfa_factory_register_render_artifact(uuid,uuid,text,uuid)') as artifact_registration;

select relname,relrowsecurity,has_table_privilege('anon',oid,'SELECT') as anon_read
from pg_class where relnamespace='public'::regnamespace
 and relname in ('factory_scene_timelines','factory_render_artifacts','factory_text_jobs','factory_text_reviews','factory_storyboard_drafts');
