# Phased implementation roadmap

Each phase gets its own branch, migration review, preview, tests, and explicit user approval. No production deployment or paid actions without approval.

| Phase | Screens | Deliverables and exit criteria |
|---|---|---|
| 0 | — | Private new repo; initialize React + TypeScript + Vite + Tailwind; lint, tests, CI, staging environment, secrets plan; approve architecture. |
| 1 | 01–03 | Shared adaptive UI, Auth, workspace/brand onboarding, dashboard, wizard, project CRUD; test membership isolation and project persistence. Establish credit/pricing foundations and minimal settings needed by all phases. |
| 2 | 04–07, 16–18 | Canonical storyboard revisions, real media storage, queue, video/documentary workflows, timeline and export; test versioning, authorized job/credit reservations, failures and output validation. Implement minimum review checkpoint required before paid generation. |
| 3 | 08–11, 15 | Creative studios, brand kit, reusable assets, regional-language controls; verify provider capability and non-destructive editing. |
| 4 | 12–14 | Evidence-aware research, SEO, assistant planning, calendar/campaigns; no live publishing until Phase 5. |
| 5 | 19–22 | Exact-export approval, social connection and scheduling, AI agents, real analytics; validate permissions, cost caps, idempotency, approval revocation and confirmed publication. Enable integrations only after verification. |
| 6 | 23–25 | Billing UI and payment integration, full Settings, separate Admin; test payment reconciliation, role enforcement, audit and flags. |
| 7 | — | Security, accessibility, performance, end-to-end regression, staging UAT, backups/restore drill, deployment and optional legacy migration plan. |

The order deliberately brings Media Library, Render Queue and Export Center forward because production depends on them. Credit ledger/pricing schema starts in Phase 1; do not enable paid provider calls until the actual credit enforcement service is tested. Phase 6 completes commercial billing; no live checkout before then.

## Acceptance gate for every phase
- Provide actual screenshots (1440×900 desktop, ~390×844 mobile, tablet), changed files, migration diff, and test/build output.
- Verify light/dark/system, keyboard focus, loading, empty/error/retry states; test auth and tenant isolation.
- Identify implemented, beta, proposed, unavailable and unverified features; no fabricated usage or pricing.
- Use branches `phase/01-foundation` etc.; merge only after user approval. Keep current legacy app untouched.

Phase 5B implements YouTube authorization, exact-approved export scheduling and worker reconciliation. Live staging acceptance is pending and other platforms remain disabled. [Phase 5B setup](PHASE_5B.md)

Phase 5C implements two local deterministic workflows, its Agent Manager, and six production templates that stop at unsupported steps. Paid orchestration, provider adapters and hosted verification remain pending. [Phase 5C setup and readiness](PHASE_5C.md)

Phase 5D adds YouTube analytics collection behind staging configuration, content intelligence, and a zero-credit Analytics Agent. Live provider and policy acceptance remain pending. [Phase 5D setup and capabilities](PHASE_5D.md)

Phase 6A adds a test-only INR credit-pack checkout and billing workspace using the existing ledger. Recurring subscriptions and live payments remain unavailable. [Phase 6A status](PHASE_6A.md)

Phase 6B adds Settings, read-only provider authentication, versioned encrypted credentials and in-app notifications. Generation continues through existing verified offers. [Phase 6B setup](PHASE_6B.md)

Phase 6C adds platform administration, scoped financial operations, workers, support and incidents. Live feature restrictions and staging gates remain in effect. [Phase 6C setup](PHASE_6C.md)

Phase 7A adds authentication, invitation, wallet budget, database preflight and CI security controls. Local verification and hosted acceptance are recorded separately. [Phase 7A guide](PHASE_7A.md)

Phase 7B adds opt-in resumable media validation, timeline previews, subtitle tools, worker render profiles and bounded verified MP4 packages. Long-form and hosted acceptance remain pending. [Phase 7B status](PHASE_7B.md)

Phase 7C adds gated text execution for OpenAI BYOK and local Ollama, workflow-attributed Assistant credits and an exact storyboard checkpoint. Live providers, local hardware and end-to-end automated media generation remain pending. [Phase 7C status](PHASE_7C.md)

Phase 7D adds streamed YouTube upload recovery, bounded analytics reads and test subscription lifecycle and fulfillment. Meta, hosted acceptance and live billing remain pending. [Phase 7D status](PHASE_7D.md)

Phase 7E adds operator worker supervision, real PostgreSQL race and restore drills, Chromium and accessibility fixtures, and an opt-in extended 1080p profile. Hosted acceptance remains required. [Phase 7E status](PHASE_7E.md)

## Phase 7F

Phase 7F adds staging controls and acceptance tooling. All release decisions remain blocked pending hosted evidence and owner approval. See [Phase 7F](PHASE_7F.md).

## Phase 8

[Phase 8](PHASE_8.md) adds versioned production series, Vault sources, editorial topics, approved episode projects and staging planning occurrences.

## Phase 9

See the [Phase 9 capability matrix](PHASE_9.md) and the [staging workflow](CAMPAIGN_WORKFLOWS.md). Hosted release gates remain in force.
