# Supabase setup and database safety

## New database, not legacy
Create a fresh Supabase project. Never run these scripts against the existing CreatorFlowAI database. The six timestamped migrations create 64 proposed tables, helper functions, RLS policies and a private media bucket. They do not seed users, subscription prices, providers, credits, or admin roles.

### Manual SQL Editor approach (your preferred workflow)
1. Open the NEW project's SQL Editor. Review `supabase/migrations/202611290001_foundation.sql`, paste and Run it. Verify success; do not re-run a successful migration.
2. Apply later migration files in ascending order only when the corresponding phase is approved. Each has a transaction. If a phase fails, investigate before continuing.
3. Alternative for a disposable integration database: run `supabase/ALL_PHASES.sql` once, instead of all six individual files. It has one transaction per phase, not a single atomic transaction for the entire install.
4. Once all six are installed, run `supabase/tests/catalog_checks.sql`. Expected zero rows from both queries. These are only catalog checks, not an authorization test.
5. Preserve the migration files and record the manually applied migration versions. SQL Editor does not automatically maintain CLI migration history; if switching to CLI later, reconcile history with `supabase migration list` and repair only after verifying actual applied versions. Do not blindly run `db push` against manually migrated schema.

### Alternative CLI workflow
In a properly initialized and linked NEW staging project, use `supabase db push` after reviewing migration history. Do not use both CLI and manual application for the same migrations. Use local disposable database for reset/tests, never legacy or production.

## Current security model

Authenticated application calls use scoped reads and RPCs for project creation, memberships, preferences, approvals and wallet operations. RLS and role checks enforce current identity and tenant ownership. Service-only Edge and worker paths have separate grants. The private media bucket is accessed through validated ingest and short-lived signed URLs. Provider vault and platform controls are audited separately. See [security architecture](SECURITY_ARCHITECTURE.md).

Use the [consolidated production preflight](../supabase/tests/production_preflight.sql) and [security inventory](../supabase/tests/security_preflight.sql) to inspect the installed schema before any approved SQL changes. The six baseline migrations are the start of the history. The combined file represents that historical baseline and must only be used once on an empty database that follows the combined installation path. Apply missing later incrementals in order, after verification. See [Phase 7A migration and recovery](PHASE_7A.md).

Phase 5B adds `202612010005_phase_5_social_publishing.sql` after Phase 5A. Run the [read-only preflight](../supabase/tests/publishing_preflight.sql) before making staging changes. Follow the [manual migration and verification steps](PHASE_5B.md).

Phase 5C extends the existing agent and workflow tables through `202612010006_phase_5_agent_orchestration.sql`. Run the [read-only agent preflight](../supabase/tests/agents_preflight.sql) before applying. See [manual migration and privilege checks](PHASE_5C.md).

Phase 5D reuses `analytics_measurements` and adds synchronization jobs and scoped evidence through `202612010007_phase_5_analytics_intelligence.sql`. Run the [read-only analytics preflight](../supabase/tests/analytics_preflight.sql) and follow [manual staging migration and privilege checks](PHASE_5D.md).

Phase 6A adds billing catalog, orders, test-workspace entitlement and payment reconciliation through `202612010008_phase_6_billing.sql`. Run the [read-only billing preflight](../supabase/tests/billing_preflight.sql) and follow the [manual staging instructions](PHASE_6A.md).

Phase 6B adds settings, private credential revisions and scoped notifications through `202612010009_phase_6_settings_integrations.sql`. Use the [read-only preflight](../supabase/tests/settings_preflight.sql) and [manual installation guide](PHASE_6B.md).

Phase 6C extends platform administration through `202612010010_phase_6_admin_operations.sql`. Run the [read-only preflight](../supabase/tests/admin_preflight.sql) and follow the [manual migration and bootstrap guide](PHASE_6C.md).

Phase 7B adds `202612020002_phase_7_advanced_media_rendering.sql` after the Phase 7A migration. Run the [media preflight](../supabase/tests/media_rendering_preflight.sql), then follow the [manual apply and staging gates](PHASE_7B.md). The migration leaves profile renders and workspace resumable upload policy disabled by default.

Phase 7C adds `202612020003_phase_7_ai_execution_local_workers.sql` after Phase 7B. Run the read-only [AI execution preflight](../supabase/tests/ai_execution_preflight.sql), then follow the [manual migration guide](PHASE_7C.md). New workspaces remain disabled until a reviewed policy is added.

Phase 7D adds `202612020004_phase_7_social_commercial_billing.sql` after Phase 7C. Run the [social and commercial preflight](../supabase/tests/social_commercial_preflight.sql) and follow the [manual apply steps](PHASE_7D.md).

Phase 7E adds `202612020005_phase_7_production_readiness.sql` after Phase 7D. See [Phase 7E manual installation](PHASE_7E.md) and the [read-only checks](../supabase/tests/readiness_preflight.sql).

## Phase 7F

Use the read-only [production preflight](../supabase/tests/production_preflight.sql) to locate missing migrations before applying the incremental Phase 7F migration. Follow the [manual staging sequence](PRIVATE_BETA_SETUP.md) and repeat the [release preflight](../supabase/tests/release_preflight.sql).

## Phase 8

Run the [Phase 8 preflight](../supabase/tests/content_factory_preflight.sql) before manually applying the new incremental migration. The [Phase 8 guide](PHASE_8.md) explains the installation order.

## Phase 8C provider-free production

See the [Phase 8C status](PHASE_8C_COMPLETION.md) and the [staging installation and workflow](FACTORY_PRODUCTION_ORCHESTRATION.md). The existing hosted release gates apply.

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.

## Phase 9

See the [Phase 9 capability matrix](PHASE_9.md) and the [staging workflow](CAMPAIGN_WORKFLOWS.md). Hosted release gates remain in force.
