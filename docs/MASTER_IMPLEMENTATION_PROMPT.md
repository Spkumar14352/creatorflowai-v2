# Master implementation prompt — new repository

Act as a senior SaaS architect and React/TypeScript/Tailwind/Supabase engineer. Build CreatorFlowAI by ProdXStore, tagline: From Idea to Ready-to-Publish Content, in a NEW PRIVATE GitHub repository `spkumar14352/creatorflowai-v2`. Never edit, deploy, reset or migrate the existing application/repository/database without separately approved instructions.

This package contains the 25 approved UI prototypes, screenshots, design tokens, phase roadmap and proposed SQL migrations. Read README.md, docs/PHASES.md, docs/DESIGN_INDEX.md, docs/DATABASE.md, design/design-tokens.json, and the relevant phase migration. Treat design references as visual specifications, not runnable production React code.

Start Phase 0 only: verify authenticated GitHub access and repository ownership/name availability, create the private repo if authorized (otherwise report the blocker), initialize React + TypeScript + Vite + Tailwind and a test/CI setup, commit the handoff files, establish a new Supabase staging project connection using environment variables, and propose route and service architecture. Do not run SQL on my old database or deploy to production. I will apply the SQL myself after review.

After approval proceed one phase at a time. Keep design references, migrations and app source in the new repository. Reuse shared components and business services. Implement server-side APIs for all mutations; validate Auth and role/brand scope before using privileged credentials. Use real provider adapters only when configured and verified; otherwise show unavailable. Never fake prices, progress, credit balances, successful payments, analytics or publication results.

Use canonical reviewed storyboard versions for generation; preserve raw visual masters and versioned assets; allow selective regeneration. Implement credits using atomic reservations and idempotent settlement; reconcile provider charges before retries. Approve exact exported file/checksum and platform metadata where applicable; revalidate approval and account permissions at execution time. Keep admin separate with server-enforced roles, append-only audit events and safe rollouts. No sensitive tokens in frontend, logs, source control, or exports.

Implement all 25 modules per docs/DESIGN_INDEX.md and docs/PHASES.md; respect approved system default, Manrope/Inter, regional fonts, accessible responsive controls. Report each phase’s real screenshots, modified files, build/test results, database changes, open issues and readiness. Stop for my approval before proceeding. Do not mark features as implemented merely because UI exists.

Important: SQL is a proposed schema baseline, not an audited production database. Review constraints, access policies, business rules and migration compatibility; add automated tests in a disposable Supabase instance before production. Do not execute migrations until I authorize the target.
