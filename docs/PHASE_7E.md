# Phase 7E production readiness

The Phase 7D baseline is `a1b7c78f039045d49ffe040da9bd1dd3151ecbd3`. Its main CI passed before implementation. Release approval is still gated by hosted evidence.

| Workstream | Delivered | Remaining |
| --- | --- | --- |
| 7E.1 Critical remediation | Measured, opt-in five-minute render profile, secure streamed inputs and file-backed upload, exact lease and storage checks | Hosted end-to-end Storage acceptance, real provider workflow and interrupted hosted render |
| 7E.2 Worker reliability | Cross-platform supervisor, exclusive database lane leases, safe status and logs, Linux systemd template, operator observations | Installation, host resource sizing, sustained hosted scheduler measurements and operational alert expansion |
| 7E.3 Verification | Real PostgreSQL races, Chromium fixtures and axe, route-level splitting, moving-source FFmpeg benchmarks | Hosted Auth and RLS tests, full topic-to-export browser journey, live providers and manual accessibility audit |
| 7E.4 Recovery | Disposable restore drill, migration preflights, backup, deployment and release gates | Hosted backup coverage, full off-site restore with managed Auth and private Storage, explicit release approval |

## Manual database steps

1. Verify the intended V2 staging project and run [production preflight](../supabase/tests/production_preflight.sql). Phase 7E markers should be missing until application.
2. After SQL approval, manually apply [202612020005_phase_7_production_readiness.sql](../supabase/migrations/202612020005_phase_7_production_readiness.sql) once, after verified Phase 7D. Then rerun both the production and [readiness preflights](../supabase/tests/readiness_preflight.sql).
3. Review registered operator access, queue observations, Storage, and worker staging acceptance before turning on any lane. The extended profile is disabled by default. The [orphan report](../supabase/tests/storage_orphan_report.sql) is an operator-reviewed sample.

[Readiness register](PRODUCTION_READINESS_REGISTER.md) · [Release gates](RELEASE_ACCEPTANCE.md) · [Deployment runbook](DEPLOYMENT_RUNBOOK.md)
