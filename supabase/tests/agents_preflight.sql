-- Read only. Compare before and after the Phase 5C staging migration.
select current_database(), current_user;
select to_regclass('public.agent_configurations') as agent_configs,
       to_regclass('public.workflow_runs') as workflows,
       to_regclass('public.agent_tasks') as tasks,
       to_regclass('public.task_dependencies') as dependencies,
       to_regclass('public.workflow_checkpoints') as checkpoints,
       to_regprocedure('public.cfa_creative_writer(uuid,boolean)') as scoped_writer,
       to_regprocedure('public.cfa_submit_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric)') as assistant_signature_check,
       to_regprocedure('public.cfa_review_decide(uuid,uuid,uuid,text,jsonb,text)') as exact_reviews,
       to_regprocedure('public.cfa_claim_publishing(uuid)') as publishing_phase,
       to_regprocedure('public.cfa_agent_claim()') as agent_phase;
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema='public'
  and grantee in ('anon','authenticated','service_role')
  and table_name in ('agent_configurations','workflow_runs','agent_tasks','task_dependencies','workflow_checkpoints','agent_events')
order by table_name, grantee, privilege_type;
