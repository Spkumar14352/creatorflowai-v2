-- Read-only. A missing Phase 8 object is expected before the incremental migration.
select object_name,
       case when to_regclass('public.' || object_name) is null then 'Missing'
            when not (select relrowsecurity from pg_class where oid=to_regclass('public.' || object_name)) then 'RLS missing'
            else 'Present' end as status
from unnest(array['factory_series','factory_series_versions','factory_vault','factory_vault_versions',
                  'factory_topics','factory_episodes','factory_schedules','factory_schedule_policy','factory_occurrences']) object_name;
select to_regprocedure('public.cfa_release_identity()') as release_identity,
       to_regprocedure('public.cfa_factory_record_due()') as planning_scheduler;
