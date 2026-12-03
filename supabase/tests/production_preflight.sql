-- Read-only. Run in the selected V2 staging SQL Editor.
with markers(phase,area,relation_name,rpc_name) as (values
 ('1','Foundation and Auth profiles','public.profiles',null),
 ('1','Personal preferences','public.user_preferences',null),
 ('1','Workspace roles','public.workspace_members','public.cfa_can_read_workspace(uuid)'),
 ('1','Brand roles','public.brand_members','public.cfa_can_read_brand(uuid)'),
 ('1','Projects','public.projects','public.cfa_write_project(uuid,text,uuid,text,text,jsonb)'),
 ('2','Versioned media','public.asset_versions','public.cfa_ingest_media(uuid,uuid,uuid,uuid,text,text,text,bigint,text,boolean)'),
 ('2','Storyboards','public.blueprint_versions',null),
 ('2','Timelines','public.timeline_versions',null),
 ('2','Generation queue','public.generation_jobs',null),
 ('2','Exports','public.exports',null),
 ('2','Credit accounts','public.credit_accounts',null),
 ('2','Credit ledger','public.credit_ledger',null),
 ('2','Production reservations','public.production_reservations',null),
 ('2','Provider models','public.provider_models',null),
 ('2','Verified pricing','public.pricing_rates',null),
 ('3','Creative workspace','public.studio_drafts',null),
 ('4','Research','public.research_briefs',null),
 ('4','SEO','public.seo_packages',null),
 ('4','Assistant','public.assistant_requests','public.cfa_submit_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric)'),
 ('4','Planner','public.planner_items',null),
 ('5A','Exact review','public.review_decisions','public.cfa_review_decide(uuid,uuid,uuid,text,jsonb,text)'),
 ('5B','Publishing','public.publishing_jobs','public.cfa_claim_publishing(uuid)'),
 ('5C','Agent orchestration','public.agent_tasks','public.cfa_agent_claim()'),
 ('5D','Analytics','public.analytics_measurements','public.cfa_analytics_claim()'),
 ('6A','Billing','public.billing_orders','public.cfa_billing_claim_event()'),
 ('6B','Settings','public.workspace_settings','public.cfa_settings_snapshot(uuid)'),
 ('6B','Credential vault','public.ai_credentials',null),
 ('6B','Notifications','public.notification_events','public.cfa_notification_list(uuid,text,bigint)'),
 ('6C','Platform administration','public.platform_admins','public.cfa_platform_access()'),
 ('6C','Support','public.support_messages',null),
 ('6C','Worker observations','public.platform_worker_registry','public.cfa_platform_heartbeat(uuid,text,text,text)'),
 ('7A','Workspace invitations','public.workspace_invitations','public.cfa_invitation_accept(text)'),
 ('7A','Wallet caps','public.workspace_spend_limits','public.cfa_set_spend_limits(uuid,integer,jsonb)'),
 ('7B','Render plans','public.render_plans','public.cfa_profile_render_claim(text[])'),
 ('7B','Resumable media','public.media_upload_sessions','public.cfa_large_media_claim()'),
 ('7C','AI execution','public.ai_text_executions','public.cfa_ai_claim_text(text,text)'),
 ('7C','Scoped local workers','public.ai_local_workers','public.cfa_ai_worker_list(uuid)'),
 ('7D','Verified test subscriptions','public.billing_subscriptions','public.cfa_test_subscription_overview(uuid)'),
 ('7D','Upload acknowledgements','public.publishing_attempts','public.cfa_record_youtube_offset(uuid,uuid,bigint)'),
 ('7E','Worker scheduler','public.worker_scheduler_slots','public.cfa_scheduler_acquire(text,uuid)'),
 ('7E','Extended render registration','public.render_execution','public.cfa_extended_render_ingest(uuid,uuid,bigint,text,boolean)'),
 ('7F','Release controls','public.release_controls','public.cfa_release_identity()'),
 ('7F','Beta tester eligibility','public.release_beta_testers','public.cfa_release_pre_request()'),
 ('8C','Factory production plans','public.factory_production_plans','public.cfa_factory_queue_production(uuid,uuid,text,boolean)'),
 ('8C','Factory production reviews','public.factory_production_reviews','public.cfa_factory_review_production(uuid,uuid,text,text)')
), resolved as (
 select *,to_regclass(relation_name) as relation_oid,to_regprocedure(rpc_name) as routine_oid from markers
)
select phase,area,case when relation_oid is null or (rpc_name is not null and routine_oid is null) then 'Missing'
  when not exists(select 1 from pg_class c where c.oid=relation_oid and c.relrowsecurity) then 'Incorrect'
  else 'Present' end as result, relation_name,rpc_name
from resolved
union all
select '2','Private media bucket',case when exists(select 1 from storage.buckets where id='cfa-private-media' and not public) then 'Present'
  when exists(select 1 from storage.buckets where id='cfa-private-media') then 'Incorrect' else 'Missing' end,null,null
union all
select '7A','Wallet reservation cap trigger',case when to_regclass('public.production_reservations') is null then 'Missing'
  when exists(select 1 from pg_trigger where tgrelid=to_regclass('public.production_reservations')
   and tgname='cfa_enforce_spend_limits' and tgenabled in ('O','A')) then 'Present'
  when to_regclass('public.workspace_spend_limits') is null then 'Missing' else 'Incorrect' end,
  'public.production_reservations','public.cfa_enforce_spend_limits()'
union all
select '7A','Verified email invitation prerequisite',case when exists(
  select 1 from pg_attribute where attrelid=to_regclass('auth.users') and attname='email_confirmed_at' and not attisdropped)
  then 'Present' else 'Missing' end,'auth.users',null
union all select '7A','Hosted authorization and provider behavior','Requires review',null,null
union all select '7A','Production checkout activation','Not applicable',null,null
order by phase,area;
