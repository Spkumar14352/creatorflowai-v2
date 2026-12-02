# Batch A production setup

## Before applying migrations

Run the [read-only Supabase preflight](../supabase/tests/batch_a_preflight.sql) in the dedicated V2 staging project. Verify the project, brand, reviewed storyboard, timeline, media, credit, pricing, and export relations and the private bucket. The Batch A reservation table and submit function are expected to be absent until the new migrations are applied. The combined handoff installs the original phase schemas. It does not install the numbered follow-up migrations dated 20261130.

If the relevant earlier application migrations are missing, review them individually and apply only the missing dependencies before Batch A. Run the following new files once from Supabase SQL Editor, in order, after reviewing them:

1. [Production queue and reservations](../supabase/migrations/202611300005_phase_2_production_queue.sql)
2. [Raw master exports](../supabase/migrations/202611300006_phase_2_raw_master_export.sql)
3. [Timeline render workflow](../supabase/migrations/202611300007_phase_2_timeline_render.sql)

No application logic automatically runs these migrations.

## Runtime configuration

The browser uses only the existing public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Vercel needs both at build time and a fresh deployment. The repository Vercel rewrite serves the app at nested routes. Configure and deploy the staging media Edge Functions as described in the [Phase 2 migration review](PHASE_2_MIGRATION_REVIEW.md).

Run the workers on a trusted host with Node 24, FFmpeg and FFprobe. Use an isolated, resource-limited worker process for untrusted media. The render worker expects H.264, AAC, and the drawtext filter. Store `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and (for video generation) `REPLICATE_API_TOKEN` in that host's secret settings. Keep these values out of Vite and Git. Configure `CFA_RENDER_FONT` for text overlays. For regional scripts, set `CFA_RENDER_FONT_TE`, `CFA_RENDER_FONT_HI`, or the relevant language prefix to installed font files and verify script shaping in the renderer.

In V2 staging, an operator must verify the Replicate model's immutable version hash, supported prompt input, output hostname and MP4 format, output size, and commercial terms. Set `REPLICATE_SEND_DURATION=true` only for a model that accepts the worker's numeric duration in seconds. Configure an enabled `scene_video` model with provider `replicate`, that model version hash, a verified fixed `credit_per_scene` price, and a funded workspace credit account. Set the model's `worker_ready` capability only after verified worker configuration and pricing. This code makes no assumptions about provider prices or balances.

## Operator commands

```sh
node workers/scene-production.ts claim
node workers/scene-production.ts poll JOB_UUID
node workers/scene-production.ts reconcile JOB_UUID VERIFIED_CREDITS
node workers/timeline-render.ts claim
node workers/timeline-render.ts resume EXPORT_UUID
node workers/timeline-render.ts fail EXPORT_UUID
```

Claim only from the trusted worker. The claim is committed before the external call. If submission is ambiguous, keep the job claimed and reconcile using provider records. Never resubmit it from an empty reference. If the provider returned a reference and recording it failed, recover that exact reference in a trusted operation before polling. The reconciliation command requires an operator-verified failed or cancelled provider charge. It allows a selective retry only for a confirmed zero-credit outcome. A completed, verified scene is charged its fixed, previously approved customer credit price. Replicate does not supply percentage progress in this adapter. The browser displays status and only displays a percentage when actually recorded by the service.

The timeline worker claims exact saved versions and builds actual private MP4 artifacts with reusable raw visual masters. It can overlay verified video and images, mix audio tracks, and draw subtitle, text, and branding layers. It currently supports MP4, WAV, PNG, JPEG, and WebP sources with up to 24 clips, a master up to 90 seconds, 720p/24 fps output, and the shared 8 MiB private storage limit. Raw MP4 exports reference the exact original asset version. Hosted processing requires a scheduler or an operator running these commands. No Vercel frontend process claims jobs.

If a timeline render fails before the artifact is registered, resume only after resolving the failure or mark it failed before requesting a replacement. Use one worker per claimed export. The asset and export identifiers are stable, which allows recovery if finalization succeeds before the worker loses its response.

## Verification before approving Batch A

- Verify a reviewed scene submission with an authorized account and an independently verified price. Test another brand, inadequate permissions, insufficient balance, duplicate submissions, cancellation, and retry after reconciled failure.
- Verify the provider returns an actual MP4 and the stored artifact and credit settlement match the approved job.
- Use a saved multilingual timeline, render the MP4 in staging, and download it from Export Center. Confirm both language versions use the same raw master. Verify Telugu and Hindi text and check accessible features and the private download boundary.
- This implementation covers reviewed-scene production in the two video studios. Documentary research automation, generative scripting, richer provider controls, mixed editing preview, and non-MP4 exports are still pending.

Phase 7B retains the Batch A worker path for legacy jobs and adds leased, opt-in profile rendering through a separate claim command. See the [current profile and worker limits](PHASE_7B.md).
