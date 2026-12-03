# Phase 8 Content Factory

| Module | Current implementation |
| --- | --- |
| 8A Content Factory | Brand-scoped dashboard and routes. Series and Vault records are persisted, with immutable revisions and optimistic editing. |
| 8B Editorial planning | Manual and Vault-linked topic proposals, deterministic normalized title and source hints, manager decisions, and optional public GitHub metadata. External lookup needs Edge configuration and hosted verification. |
| 8C Production | Approved topics create existing project records atomically and pin their series version. The pipeline reads real storyboard and export status and opens the existing project, research, Assistant, Agent Manager, timeline and Approval Center. It can prepare a zero-credit agent workflow draft for separate review. A single automatic end-to-end workflow and a full artifact checkpoint map remain pending. |
| 8D Scheduling | Durable staging-only planning occurrences with timezone, ISO weekdays and deduplication. The workspace policy and worker are off by default. An optional editorial Vault collection can supply a new proposed topic. Occurrences do not create jobs or episodes. Production calendar, per-series budget estimates, and analytics remain in the existing tools. There is no automated analytics-to-topic feedback. |

Run the [read-only release preflight](../supabase/tests/production_preflight.sql) and [factory preflight](../supabase/tests/content_factory_preflight.sql) in a dedicated V2 staging SQL Editor. Confirm the Phase 7F objects and environment before applying [the new incremental migration](../supabase/migrations/202612020007_phase_8_content_factory.sql) once, manually. Repeat both inventories after installation. An existing installation should receive only its reviewed missing increments.

See [architecture](CONTENT_FACTORY_ARCHITECTURE.md), [Series Manager](SERIES_MANAGER.md), [Vault](VIRTUAL_VAULT.md), [AI Shortcut Telugu](AI_SHORTCUT_TELUGU_TEMPLATE.md), [scheduler](FACTORY_SCHEDULER.md), and [agent readiness](FACTORY_AGENT_READINESS.md).

The Phase 7F release restrictions still apply. Commercial release, real generation, public registration and external publication require separate acceptance and owner authorization. Phase 8 does not authorize or start them.

## Development verification

The Phase 7F baseline `0d6e53a2beb5a1e6b4bd97979c1e3d8ffd76bffe` passed after rerunning [main CI](https://github.com/Spkumar14352/creatorflowai-v2/actions/runs/46895252509). The original readiness failure connected to the temporary PostgreSQL initialization process. The disposable test now waits for the final TCP listener.

Local Chromium exercised the Series Manager starter and Vault saving on desktop and mobile with synthetic API responses. The PostgreSQL fixture verified approved episode creation, version and evidence pinning, original project quota enforcement, duplicate protection, tenant isolation, a zero-credit workflow draft, disabled schedule behavior, replay protection and beta revocation. The local media fixture verified a 30-second 720×1280, 25 FPS Telugu-subtitled MP4 with SHA-256 `86c05e41c18ebdec72ee4f938347a36503f69e7ed15513e69fb97f0b2659127f`.

Hosted verification is pending. The local attempt to access the public GitHub API could not resolve its hostname. No production deployment, hosted SQL, payments or external publishing was performed.

## Phase 8C provider-free production

See the [Phase 8C status](PHASE_8C_COMPLETION.md) and the [staging installation and workflow](FACTORY_PRODUCTION_ORCHESTRATION.md). The existing hosted release gates apply.

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.
