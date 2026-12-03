# Factory production orchestration

1. Open **Content Factory → Production Pipeline** after editorial approval and episode creation. Prepare the existing agent workflow draft if needed. Author the episode script, review the exact storyboard in Storyboard Editor, and upload a licensed visual master and narration through the existing media service.
2. Prepare a production plan in the episode. Select the reviewed storyboard, verified MP4 and WAV, and portrait, landscape or square 720p at 24 FPS. The script and storyboard narration are human-authored for the provider-free path. The plan pins source versions and checksums, episode, project, series revision, existing workflow reference and storyboard hash.
3. The manager or reviewer approves the exact hash. Select **Assemble timeline and queue render**. The transaction validates the newest plan and storyboard, active permissions, approved staging workspace, and unchanged sources. It writes the ordered subtitle intervals and full-length audio track using the existing timeline RPC, and queues the existing profile renderer. It does not make paid generation requests or change the scheduler.
4. The ordinary render worker validates the signed source checksums and file bounds, renders, fully decodes the output, checks the Factory duration and registers the existing export. Refresh the episode to view the actual queue stage. An unclaimed render can be cancelled. Failed exports may be explicitly retried up to three dispatches, using the same timeline. Reconciliation remains in the existing worker operations flow.
5. Download the MP4, subtitle file or checksum manifest from the episode, and review the exact export in Approval Center. Publishing stays under its existing separately authorized controls. A superseded or revoked Factory plan blocks later publishing eligibility.

Short support requires an exact storyboard totaling the episode target, no more than 90 seconds, no more than 23 subtitle scenes, an MP4 visual master matching target duration, and WAV narration covering the target. Both sources must already be verified and individually fit the standard 8 MiB source limit. Longer episodes, separately cut scene files, speech synthesis and multi-track options remain in existing studio workflows.

## Staging installation

Run [production preflight](../supabase/tests/production_preflight.sql), [Phase 8 preflight](../supabase/tests/content_factory_preflight.sql) and [the 8C preflight](../supabase/tests/factory_production_preflight.sql) in the intended V2 staging SQL Editor. Resolve missing prerequisites, then manually apply [202612030001_phase_8c_production_orchestration.sql](../supabase/migrations/202612030001_phase_8c_production_orchestration.sql) once. Repeat 8C preflight. Do not replay the combined SQL.

Only after staging operator approval, enable the workspace using its approved UUID and the selected standard profile using its existing reviewed procedure:

```sql
insert into public.factory_production_policy(workspace_id,enabled)
values ('REPLACE_WITH_APPROVED_STAGING_WORKSPACE_UUID',true)
on conflict(workspace_id) do update set enabled=excluded.enabled;
-- Example only when the staging operator has approved this exact profile:
update public.media_render_profiles set enabled=true where id='portrait-720';
```

Keep the Phase 7F marker and exact V2 staging origin configured. Use the existing render lane with `CFA_WORKER_LANES=render`, `CFA_RENDER_PROFILES=portrait-720`, the required worker identity settings and `CFA_RENDER_FONT_TE` or the relevant language font. Deploy matching application and render-worker revisions after migration. The combined readiness requires private Storage and the operator-approved worker. No additional provider keys are required for the uploaded-media path.

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.
