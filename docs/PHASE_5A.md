# Batch 5A Approval Center

Approval Center has a brand-scoped inbox, verified export or media-version submission, eligible reviewer assignment, checksum-verified private preview, review comments, timestamped video feedback, version comparison, recorded checklists, decisions, revocation, and revised submissions. Export Center, completed queue outputs and Media Library link to exact source identifiers. Production and creative studios and the Planner link to project reviews.

## Read-only V2 staging preflight

The supplied [Phase 5 baseline](../supabase/migrations/202611290005_approvals_agents_publishing_analytics.sql) matches the Phase 5 transaction in the combined handoff. The original baseline defines requests and decisions, social accounts and credential references, publishing jobs and events, agent configuration, workflow runs/tasks/dependencies/checkpoints, and analytics measurements. It lacks exact review snapshots, assigned reviewers, comments and a human decision write path. Platform OAuth, execution and synchronization services are separate work.

In the dedicated V2 SQL Editor, check what is installed before running any migration.

```sql
select name, to_regclass('public.' || name) is not null as installed
from unnest(array['review_requests','review_decisions','review_comments','exports','asset_versions',
  'social_accounts','social_credentials_refs','publishing_jobs','publishing_events',
  'agent_configurations','workflow_runs','agent_tasks','task_dependencies','workflow_checkpoints','analytics_measurements']) as tables(name);

select signature, to_regprocedure(signature) is not null as installed
from unnest(array[
  'public.cfa_ingest_media(uuid,uuid,uuid,uuid,text,text,text,bigint,text,boolean)',
  'public.cfa_save_research(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)',
  'public.cfa_write_planner(uuid,uuid,text,text,text,uuid,uuid,text,text,timestamptz,timestamptz,text,text,integer)',
  'public.cfa_submit_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric)',
  'public.cfa_request_review(uuid,uuid,uuid,uuid,uuid,uuid,uuid,jsonb)',
  'public.cfa_review_decide(uuid,uuid,uuid,text,jsonb,text)'
]) as procedures(signature);

select id, public from storage.buckets where id='cfa-private-media';
```

If the combined SQL succeeded and the original Phase 5 tables exist, skip the baseline migration. If they are missing or partially installed, inspect the live schema before running further SQL. Once the baseline and earlier production dependencies are confirmed, review and manually apply [202612010004_phase_5_exact_reviews.sql](../supabase/migrations/202612010004_phase_5_exact_reviews.sql) once if its markers are absent. The app and CI never apply SQL. The cloud proxy blocked access to live Supabase.

## Configuration and security

Use the existing browser Supabase variables and deployed `media-download` Edge Function with authorized staging origins. No new API keys, paid providers, OAuth applications or workers are required for this batch.

A manager or creator submits an immutable reviewed metadata snapshot against an exact export or media version. Submission checks active brand and workspace membership, a valid project, the verified output and its SHA-256, and an eligible assigned manager or reviewer. Only the assigned reviewer with current membership can decide or revoke. The browser verifies size and SHA-256 before offering approval for an exact preview. The database independently rechecks the version, recorded checksum, export settings and required checklist at approval. Reviewed asset and export records reject in-place updates. SQL privileges prevent the usual service role from writing approval requests or decisions directly. This does not provide stronger identity verification such as MFA; a decision is attributed to the signed-in reviewer.

Comments and version metadata are readable only by brand members. Manager, creator and reviewer roles can add feedback. Video feedback can record the playback time. Decisions and requests are append-only through the app. For a rejected, revoked or change-requested version, submit changed bytes or metadata as a new review with a predecessor. Earlier approvals do not transfer. Older baseline requests without a snapshot are shown as legacy and cannot be approved through this workflow.

MP4, PNG, JPEG, WebP and WAV have in-app preview up to 8 MiB. Thumbnails and individual carousel images can be reviewed after uploading the actual exported image to Media Library. Multi-page browser PDF or ZIP exports are not registered by the existing media ingest path and do not have a multi-slide review preview. Batch 5A never schedules a publication, executes an agent, or reports platform analytics.

## Hosted acceptance checks

- Submit a real verified artifact and assign a different brand reviewer. Confirm the reviewer can verify, comment and decide. Check that the submitter, a viewer, a revoked member, and an unrelated tenant cannot decide.
- Verify exact bytes in the private preview. Request changes, submit a different version, and compare the SHA-256 values and previous metadata. Approve the revised version and revoke it with feedback. Ensure export and media mutation guards still allow new asset versions.
- Confirm read access from the production, Media Library, Render Queue, Export Center and Planner links. Exercise prior phases only with the existing staging setup and verified providers.
