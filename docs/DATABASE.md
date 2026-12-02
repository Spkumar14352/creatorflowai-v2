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

## Security model
- All new public tables enable RLS and explicitly revoke client grants. Selected non-sensitive data is readable by authorized brand members, while profile/preferences read is self-only. Conversation data is owner-only. Membership, financial, credential references, audit, admin and provider pricing data are server-only.
- All writes are server-only by design, including project creation and preferences. The future trusted server must authenticate every request, enforce workspace/brand and operation role authorization, and validate all inputs. A publishable key cannot create projects directly. `service_role` bypasses RLS; do not expose it to browsers. Provision workspace membership and brand membership in a single backend transaction; membership is not auto-granted by sign-up. No admin bootstrap is included. Use a separately reviewed secure operator procedure for initial admin.
- Private `cfa-private-media` bucket: backend validates uploads, paths, types, sizes, ownership and signs short-lived downloads. No client bucket policies are installed. Store external credentials in an approved server-side secret store, not in client-readable records.
- Brand-composite foreign keys help prevent cross-brand associations. The service must still validate project-specific associations, draft types, workflow dependency cycles, version lineage, immutable reviewed/exported revisions, and authorization per action.
- Ledger and audit tables restrict update/delete for the standard backend role; this is not tamper-proof against database owners. Build atomic credit accounting with row locks, verified pricing and idempotency. No balance or transaction-processing RPC is supplied.
- Publishing references exact review and export IDs, but the service must verify the decision is approved, not revoked, checksum matches, destination metadata is reviewed, export exists and social account is authorized. Only confirmed platform responses can mark published.
- Build secure RLS integration tests using distinct users/brands and revocation, all client mutations denied, private storage access, admin role tests, concurrent credit spend and duplicate webhook/job tests. No SQL was executed against a real PostgreSQL/Supabase database in this handoff.
- JSON fields are flexible starting contracts. Do not put credentials or sensitive raw diagnostic data in client-readable JSON; add payload validation, indexes, constraints and retention policies as implementation evolves.
- No application backend, payments, provider calls, Auth onboarding, rendering, storage uploads, scheduler or audit event writer is implemented by SQL alone.

Phase 5B adds `202612010005_phase_5_social_publishing.sql` after Phase 5A. Run the [read-only preflight](../supabase/tests/publishing_preflight.sql) before making staging changes. Follow the [manual migration and verification steps](PHASE_5B.md).

Phase 5C extends the existing agent and workflow tables through `202612010006_phase_5_agent_orchestration.sql`. Run the [read-only agent preflight](../supabase/tests/agents_preflight.sql) before applying. See [manual migration and privilege checks](PHASE_5C.md).

Phase 5D reuses `analytics_measurements` and adds synchronization jobs and scoped evidence through `202612010007_phase_5_analytics_intelligence.sql`. Run the [read-only analytics preflight](../supabase/tests/analytics_preflight.sql) and follow [manual staging migration and privilege checks](PHASE_5D.md).

Phase 6A adds billing catalog, orders, test-workspace entitlement and payment reconciliation through `202612010008_phase_6_billing.sql`. Run the [read-only billing preflight](../supabase/tests/billing_preflight.sql) and follow the [manual staging instructions](PHASE_6A.md).

Phase 6B adds settings, private credential revisions and scoped notifications through `202612010009_phase_6_settings_integrations.sql`. Use the [read-only preflight](../supabase/tests/settings_preflight.sql) and [manual installation guide](PHASE_6B.md).

Phase 6C extends platform administration through `202612010010_phase_6_admin_operations.sql`. Run the [read-only preflight](../supabase/tests/admin_preflight.sql) and follow the [manual migration and bootstrap guide](PHASE_6C.md).
