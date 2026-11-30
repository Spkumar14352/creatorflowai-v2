# Phase 1 staging setup

Phase 1 implements email sign-up, sign-in, password recovery, atomic workspace and brand onboarding, a recent-project dashboard, a four-step project wizard, and a Projects Workspace with search, format and archive filters, grid and list views, editing, archive, and restore. Project content languages include English, Telugu, Hindi and Other. Appearance stays local to the browser and defaults to System.

## Configure the dedicated V2 project

1. Create or open the dedicated V2 staging project. For a fresh project, manually run [202611290001_foundation.sql](../supabase/migrations/202611290001_foundation.sql) once in SQL Editor. If already applied, confirm the schema and skip it.
2. After reviewing the changes, manually run [202611300001_phase_1_operations.sql](../supabase/migrations/202611300001_phase_1_operations.sql) once. This adds three authenticated RPCs and requires only the foundation migration. Record both applied versions. Keep the combined SQL file and Phase 2 SQL out of this setup.
3. In Supabase, enable the Email provider and configure the staging Site URL and allowed redirect URLs. For local Vite, include `http://localhost:5173/` and `http://localhost:5173/reset-password`. Add equivalent URLs for each approved staging origin and configure email delivery before testing confirmations and recovery.
4. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the staging project's Connect dialog. The browser requires only these public settings. Keep privileged keys out of Vite. Run `npm ci` and `npm run dev`.
5. Configure a SPA fallback to `index.html` when serving the built app on staging so deep links and reset callbacks resolve.

## Authorization

Reads use the foundation RLS policies. All write RPCs identify the caller through `auth.uid()` and run with a fixed search path. Onboarding atomically creates the owner workspace, manager brand membership, preferences and an empty credit account. Project mutations check active brand and workspace membership and an allowed brand role. Manager and creator roles can mutate projects. Other brand members retain the RLS visibility granted by the foundation. Archive is soft deletion.

## Staging acceptance checks

- Confirm a new email account, sign in, create its workspace and brand, and complete the wizard. Reload after saving and verify the project. Edit, archive, and restore it. Sign out and confirm direct protected routes return to sign-in.
- Use two independent accounts with separate brands. Confirm the second account cannot read the first brand or project, even with the first project's ID. Verify that the project RPC denies cross-brand writes, viewer writes, and writes after membership revocation. Confirm direct browser writes remain denied.
- Test password reset and browser session restoration with the staging email settings.
- Run `npm run check`. Staging is needed to verify the database functions, RLS, and email delivery.

Credit balances and verified pricing UI are still pending. Projects can be organized in flat folders and favorited per account. The foundation supplies server-only pricing and ledger tables.
