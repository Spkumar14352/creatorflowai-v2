-- Read-only. Reports schema and activation counts without keys, prompts or claims.
select area, case when to_regclass(relation) is null then 'Missing' else 'Present' end as marker
from (values ('Verified model registry','public.provider_models'),
 ('Encrypted credential vault','public.ai_credentials'),('Existing generation queue','public.generation_jobs'),
 ('Phase 7B render plans','public.render_plans'),('AI execution policy','public.ai_text_execution_policy'),
 ('Job-scoped execution records','public.ai_text_executions'),('Local worker registry','public.ai_local_workers'),
 ('Workflow spend attribution','public.ai_workflow_attribution')) items(area,relation);
select c.relname,c.relrowsecurity,has_table_privilege('authenticated',c.oid,'SELECT') as browser_read
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('ai_text_execution_policy','ai_text_executions','ai_local_workers','ai_workflow_attribution','ai_storyboard_checkpoints');
