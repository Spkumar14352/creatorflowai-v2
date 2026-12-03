# Scheduled production workflows

The existing Factory scheduler records due occurrences. An optional coordinator pass uses the same supervisor lane and a bounded database claim. The database derives the actor from the stored policy, checks current membership, account and beta access, and invokes shared private project, research, workflow and render functions with that explicit actor. Browser callers continue to use authenticated RPCs. The worker does not impersonate customer sessions.

The worker attaches no paid provider requests. Human editorial approval permits episode and zero-credit workflow preparation. The provider-free coordinator only queues a current exact approved plan. Long-form episodes can prepare a workflow draft and remain planning-only. The coordinator preserves underlying export and reconciliation states. For scene-based completion it requires a verified final export with exact review, verified thumbnail with review, and saved SEO description. A failed render requires operator action.

## Staging installation

1. Run the existing production preflight, then [Factory automation preflight](../supabase/tests/factory_automation_preflight.sql) in the separate V2 staging SQL Editor. Confirm Phase 8C.2 is installed and inspect release and workspace flags.
2. Apply [202612030003_phase_8d2_scheduled_production_intelligence.sql](../supabase/migrations/202612030003_phase_8d2_scheduled_production_intelligence.sql) manually once, then rerun preflight. Leave hosted release gates and policy defaults disabled pending staging review.
3. Use existing Phase 7F identity settings and approved Factory workspace policies. Configure `CFA_WORKER_LANES=factory,render` and `CFA_ENABLE_FACTORY_SCHEDULER=true` only on the intended staging worker. Add `CFA_ENABLE_FACTORY_COORDINATOR=true` after the operator approves coordination. Use the existing render profile and language fonts.
4. Run `npm run workers -- config`, `npm run doctor`, then `npm run workers -- start` for the supervised worker. Windows and Linux use the same Node command. The existing protected Windows worker scripts and Linux persistent service guidance remain applicable.
5. Save a staging series policy and select an editor-verified Vault collection with licensed source material. Create and enable the schedule. Confirm the review and production handoffs using [the disposable workflow](FACTORY_AUTOMATION_E2E.md).

Setting the coordinator flag to false stops new automated transitions. To invalidate queued scheduled work use the durable controls in the database and dashboard, such as pausing the schedule, cancelling the occurrence or disabling the workspace policy.
