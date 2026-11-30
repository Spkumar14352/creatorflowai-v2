# Phase 0 foundation

## Application structure

| Path | Responsibility |
| --- | --- |
| `src/app/` | App entry component and appearance preference. System follows OS changes. Explicit Light and Dark selections persist in this browser. |
| `src/features/foundation/` | Root status page for Phase 0. |
| `src/lib/supabase/` | Public configuration validation and conditional browser-client initialization. |
| `src/styles/` | Tailwind integration and semantic styles based on the approved light and dark palette. Manrope and Inter are served locally with Telugu and Devanagari fallbacks. |
| `design/` | Approved reference material outside the production output. |
| `supabase/` | Original SQL references delivered with Part 01. Manual execution is gated by phase. |

## Phase 1 architecture for approval

The proposed route map is `/sign-in`, `/onboarding`, `/dashboard`, `/projects`, `/projects/new`, and `/projects/:projectId`. The dashboard and project routes will require an authenticated workspace and brand context. Keep feature views and validation in the corresponding feature folder and reuse shell, form, and feedback components as they emerge.

Read eligible data through the authenticated browser client under RLS. Route mutations through trusted server endpoints, such as Supabase Edge Functions. Each endpoint must verify the caller, authorize the operation against current membership, and derive the workspace and brand scope on the server before using privileged credentials. Provision workspace and brand memberships atomically. Use normal Auth session handling when sign-in is implemented.

## Phase 1 migration review

[202611290001_foundation.sql](../supabase/migrations/202611290001_foundation.sql) contains one transaction with 13 tables. It creates profile and preference tables, workspace and brand membership, project folders/projects/favorites, and the initial credit ledger and pricing structure. All 13 tables enable RLS. Client roles receive no write grants. Authenticated reads use self, workspace membership, or brand membership policies. Both security-definer helpers have an empty search path and derive identity through `auth.uid()`. Composite foreign keys enforce same-brand project and folder references. The credit ledger revokes update and delete from `service_role`.

- Onboarding and writes require a trusted backend. Creating an Auth user alone creates no profiles, memberships, or projects.
- Brand and project read policies allow members to read archived rows. Define archive visibility in Phase 1 and test it. Validate allowed content types, brief shape, folder cycles, and authorized writes on the server.
- Ledger and pricing tables grant no client access. Implement atomic credit accounting and test same-brand access, cross-brand denial, membership revocation, and forbidden direct writes before enabling paid actions.
- Phase 1 creates no media bucket. The combined file includes private storage in Phase 2. The bundled catalog checks target a complete install and can miss absent tables. They do not replace Phase 1 schema and authorization tests.

### When to run it

After approving Phase 0 and confirming the target is a fresh V2 staging project, run only the standalone foundation file once in that project's Supabase SQL Editor, before Phase 1 database-dependent development. The file expects the normal Supabase Auth schema and roles. Record version `202611290001` and the outcome. If the transaction fails, capture the first SQL error and stop before proceeding. Keep the combined SQL file out of this workflow. Phase 0 requires no SQL execution.

## Toolchain notes

TypeScript checks application source in strict mode. The config uses `skipLibCheck` because the installed Supabase Auth WebAuthn declarations conflict with the TypeScript DOM declarations.
