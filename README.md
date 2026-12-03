# CreatorFlowAI V2 by ProdXStore

From idea to ready-to-publish content.

With a configured Supabase project the application opens the authenticated studio. Without configuration it shows setup status.

## Implementation status

| Area | Status |
| --- | --- |
| Phase 1 | Implemented. Auth, workspace and brand onboarding, dashboard, projects, permissions, folders and favorites. |
| Media, storyboard and timeline | Implemented with incremental migrations and hosted private-media functions. Source integrity checks and timeline rendering have local verification. |
| AI Video and Documentary | Partial. Both can select reviewed scenes and submit explicitly approved offers. Automated documentary research and scripting, advanced provider controls, and mixed editing preview are pending. |
| Render Queue and credits | Implemented for the reviewed-scene workflow. Reservations, job claiming, reconciliation, cancellation and selective retries are present. Live Replicate processing requires verified models, pricing, server credentials and a worker. |
| Export Center | Raw and mixed timeline MP4 paths are implemented. The mixed renderer requires a configured FFmpeg worker. Other export formats are unavailable. |
| Brand Kit | Functional versioned identity, colors, fonts, asset links, preferences and reusable design presets. |
| Image Studio | Versioned prompt and reference media workflow. Text-to-image worker integration requires verified live configuration. |
| Thumbnail Studio | Versioned variations with image and text controls, and browser-rendered PNG/JPEG downloads. |
| Carousel Studio | Versioned slide editing and ordering, two canvas presets, and browser-rendered PNG/PDF/ZIP downloads. |
| Voiceover & Audio Studio | Versioned multilingual narration, waveform from private audio, pronunciation entries, and language timeline handoff. Live text-to-WAV generation requires verified provider configuration. |
| Research & SEO | Batch 4A provides saved research versions, citations, project-linked SEO packages, and browser JSON export. Optional Wikimedia discovery needs staging configuration. |
| AI Assistant | Owner-scoped conversations, manual drafts, nine explicit handoffs, and an opt-in OpenAI worker using shared credits. Live provider verification is pending. |
| Content Planner | Brand-scoped month/week/list/inbox planning, campaigns, time zone conversion, recurrence and rescheduling. Hosted verification is pending. |
| Approval Center | Batch 5A exact-version reviews, private checksum preview, feedback, human decisions, and resubmission. Hosted verification is pending. |
| Social Publishing, Agent Manager and Analytics | Later Phase 5 batches. |

See the [Phase 5A Approval Center guide](docs/PHASE_5A.md) for staging prerequisites and manual SQL. See the [Phase 4 Assistant and Planner guide](docs/PHASE_4BCD.md) for manual schema and staging checks. See the [Batch 4A guide](docs/PHASE_4A.md) for research setup and verification. See the [Batch B guide](docs/BATCH_B.md) for Phase 3 staging, capabilities, and limits. See the [Batch A guide](docs/BATCH_A.md) for the read-only Supabase preflight, migrations, provider configuration, worker commands and staging acceptance checks.

## Develop locally

Use Node 24.22.3 from `.nvmrc` and npm. Run from the repository root.

```sh
npm ci
npm run dev
npm run check
```

Open the local address printed by Vite. `npm run check` runs ESLint, Vitest, TypeScript, and the Vite production build. `npm run preview` serves the generated `dist/` locally. GitHub Actions runs the same checks on pushes and pull requests.

## Connect a new Supabase staging project

1. Create a dedicated V2 project in Supabase. In the project's **Connect** dialog or API settings, copy its project URL and its **publishable** key.
2. Copy `.env.example` to `.env.local` and populate `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Use the HTTPS project origin and the `sb_publishable_` key. Keep secret keys, service-role credentials, and database passwords in trusted server environments. Vite embeds browser variables in the build.
3. Restart Vite, or rebuild the app if serving a production build. The sign-in page appears after the browser initializes the client. Live verification requires the new project and a separate request to it.
4. Follow the [Phase 1 staging setup](docs/PHASE_1.md) for the manual migrations, Auth redirects, and acceptance tests.

## References

- [Phase 0 architecture and SQL review](docs/PHASE_0.md)
- [Phased roadmap](docs/PHASES.md)
- [Design index](docs/DESIGN_INDEX.md) and [approved tokens](design/design-tokens.json)
- [Database handoff](docs/DATABASE.md)
- [Original package README](docs/handoff/README.md)

The original handoff describes the complete design package. This Part 01 delivery supplies Dashboard, Create Project and Projects Workspace prototypes, 13 screenshots, the standalone Phase 1 migration, the combined six-phase SQL reference and the post-install catalog checks. Treat references for later modules and standalone migrations as awaiting future deliveries. Build and deploy from `dist/`.

### Phase 5B social publishing

The Social Publishing Studio implements exact-approved YouTube drafts, scheduling, private resumable uploads, and processing reconciliation. YouTube requires live staging acceptance. Instagram, Facebook, TikTok and LinkedIn remain disabled. See the [Phase 5B setup and status](docs/PHASE_5B.md).

### Phase 5C AI Agent Manager

The Agent Manager provides a 40-role catalog and durable, human-authorized workflow execution for zero-provider-credit production and export approval readiness reviews. Six production templates have explicit blocked steps where capabilities remain unavailable. Hosted staging acceptance is pending. See the [Phase 5C setup and readiness matrix](docs/PHASE_5C.md).

### Phase 5D content analytics

The Analytics workspace reports verified YouTube measurements when staging is configured. It includes source management, scoped reporting, observational experiments and a zero-credit Analytics Agent. Live YouTube acceptance and other platform adapters remain pending. [Phase 5D setup and metric catalog](docs/PHASE_5D.md)

### Phase 6A billing

The Billing workspace supports an operator-configured Razorpay INR test credit-pack flow, workspace ledger reporting and verified test receipts. Recurring and live checkout remain disabled. [Setup and readiness](docs/PHASE_6A.md)

### Phase 6B Settings

Settings adds persisted account and workspace preferences, scoped team controls, read-only BYOK verification, integration status and in-app notifications. BYOK and local generation remain disabled. [Phase 6B setup and readiness](docs/PHASE_6B.md)

### Phase 6C Platform Administration

The protected `/admin` workspace adds platform roles, authorized operations, dual-approved ledger adjustments, worker observations, support and incidents. Hosted role, MFA and worker acceptance remain pending. [Phase 6C guide](docs/PHASE_6C.md)

### Phase 7A security hardening

Adds account TOTP controls, secure team invitations, enforced platform-credit limits, scoped personal export and deletion review, and administrator security observations. The two supported database installation paths and representative authorization boundaries are covered by disposable local tests. Hosted acceptance remains pending. [Setup and verification](docs/PHASE_7A.md) · [Staging checklist](docs/STAGING_ACCEPTANCE.md)

### Phase 7B media and rendering

Adds opt-in resumable MP4/WAV ingest, private previews, mixed timeline playback, subtitle tools, leased profile renders and bounded verified export packages. Local renders reached 90 seconds at 1080p. Hosted upload and worker acceptance, long-form segmented processing and larger profiles remain pending. [Phase 7B status](docs/PHASE_7B.md)

### Phase 7C AI execution

Adds opt-in OpenAI text BYOK, scoped Ollama workers, attributed Assistant workflow spending and reviewed-storyboard attachments. Provider requests and local model execution require staging verification. [Phase 7C status](docs/PHASE_7C.md)

### Phase 7D publishing and billing

Adds recoverable chunked YouTube uploads and a gated Razorpay test subscription and renewal flow. Hosted acceptance, Meta publishing and analytics, and live commercial billing remain pending. [Phase 7D status](docs/PHASE_7D.md)

### Phase 7E production readiness

Adds worker supervision, concurrency and restore drills, responsive browser fixtures, route splitting and an opt-in five-minute render profile. Hosted release gates remain open. [Phase 7E status](docs/PHASE_7E.md)

## Phase 7F

Phase 7F prepares controlled staging access and records launch evidence. Private beta, public beta and commercial release remain blocked pending hosted verification and owner approval. Start with [Phase 7F](docs/PHASE_7F.md).

## Phase 8

[Phase 8](docs/PHASE_8.md) documents the Content Factory foundation, current module readiness and remaining staging acceptance.

## Phase 8D.2

See the [scheduled production capability matrix](docs/PHASE_8D2_COMPLETION.md) and [staging workflow](docs/SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.

## Phase 9

See the [Phase 9 capability matrix](docs/PHASE_9.md) and the [staging workflow](docs/CAMPAIGN_WORKFLOWS.md). Hosted release gates remain in force.
