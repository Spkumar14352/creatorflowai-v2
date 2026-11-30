# Phase 2 prerequisite and migration review

The repository baseline at `0908c53` contains the Phase 0 shell, adaptive design tokens, public Supabase configuration, and the Phase 1 SQL file. There is no Phase 1 application code for Auth, workspace or brand onboarding, the dashboard, project creation, or the Projects Workspace. A live staging connection and tenant isolation are unverified. Phase 2 server and UI work depend on the authenticated project and brand context from Phase 1.

## SQL compatibility

[202611290002_video_and_media.sql](../supabase/migrations/202611290002_video_and_media.sql) is the unmodified Part 02 migration. Its 80 statements parse as PostgreSQL. Its statements match the Phase 2 section of the combined handoff. The preceding standalone Phase 1 transaction also matches its combined counterpart.

The Phase 2 foreign keys reference Phase 1's `brands`, `projects` and `provider_models`. The Phase 1 `(brand_id, id)` uniqueness on projects supports the composite project references. Phase 2 also relies on Supabase Auth and Storage and on Phase 1's `cfa_can_read_brand` function. That helper checks both brand and workspace membership. Each of the 11 new tables enables RLS, revokes client writes, and grants authenticated reads through brand-scoped policies. These are static findings. SQL execution and tenant isolation tests against Supabase are pending.

| Area | What the schema provides | What the service must enforce |
| --- | --- | --- |
| Storage | Private `cfa-private-media` bucket, unique version paths and a brand-prefix check. The migration adds no client object policies. | Authorize uploads and short-lived signed downloads on the server. Verify existing Storage policies, full object paths, content type, size and checksum. Use new immutable paths for every version. |
| Asset versions | Same-brand parent reference and unique per-asset version numbers. | Require the parent to belong to the same asset, prevent cycles, and protect previously accepted bytes and metadata. |
| Blueprint versions | Per-project versions and hashes, review fields, ordered scenes, and same-project foreign keys. | Freeze reviewed snapshots. Require generation to use an explicit reviewed version and verify that each requested scene exists in that version. Job references to blueprint and scene are nullable and independent. |
| Jobs and retries | Job idempotency key, attempts, events, status constraints and an output requirement for completed jobs. | Use one shared service with transactional job claims and idempotent transitions. Reconcile ambiguous provider outcomes before retrying. The migration defines no dependency graph, queue claim mechanism, or provider idempotency contract. |
| Credits and provider models | Phase 1 supplies server-only ledger, account, model and pricing tables. | Bind reservations and settlements to jobs via a reviewed transactional design. Lock the account, use a stable idempotency key per financial operation, and reconcile actual costs before releasing or retrying. |
| Timeline and export | Per-project timeline versions, same-brand reusable masters, and export pointers to a timeline and output. | Validate project usage, renderer capability and artifact checksums. Preserve immutable timeline settings and output bytes for future approval. Reuse raw visual masters across language layers. |

## Manual execution gate

Hold Phase 2 SQL until Phase 1 is available, the dedicated V2 staging project's Phase 1 schema is confirmed, and the staging migration is approved. Check that version `202611290002` has not been applied and that the storage bucket ID is available. Paste only [the standalone Phase 2 file](../supabase/migrations/202611290002_video_and_media.sql) into that project's SQL Editor and run it once. The file wraps the changes in a transaction. Record the version and outcome. If execution fails, capture the first error and stop. Keep the combined SQL file out of the manual migration sequence.

After execution, verify all 11 tables and the private bucket. Test reads with same-brand, other-brand, and revoked-membership users. Check direct client write denial and protected object access before wiring any provider or renderer. The bundled full-install catalog checks do not cover these runtime behaviors.

## First application batch

The authenticated studio now includes Media Library, Render Queue and Export Center routes. They use actual records scoped to the selected brand, with separate loading, empty, and retry states. The Media Library hides archived assets. The Render Queue displays progress only when the database supplies it. The Export Center shows history and recorded verification dates.

This batch provides read-only views. Uploads, signed downloads, job submission and retries, credit reservations, rendering, and exports require server-side production services. Live use also requires the dedicated V2 staging project's Phase 1 schema and authorization checks, followed by manual application of the standalone Phase 2 migration. Use the existing Phase 1 public Supabase configuration. No additional browser variables are required for this batch.

## Private media versions and downloads

Media Library can list the selected asset's version metadata and request a time-limited attachment for a verified version. The Edge Function validates the user's token with Supabase Auth, uses the caller's RLS context to look up the version on an active asset, and uses a server-side credential only to sign the resolved object in the private bucket. Direct object permissions are unchanged. No extra SQL is required for this batch.

For the approved V2 staging project:

1. Confirm the Phase 2 schema and private bucket already exist. If the combined handoff completed successfully, do not run the standalone Phase 2 migration again.
2. Set the Edge Function secret `CFA_STUDIO_ORIGINS` to a comma-separated list of exact app origins, such as `http://localhost:5173` and your staging origin. Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` inside hosted Edge Functions. Keep the service-role key server-side.
3. With the Supabase CLI authenticated, deploy from the repository root using `supabase functions deploy media-download --project-ref YOUR_V2_STAGING_REF`. The function checks the Supabase Auth token itself, so its gateway JWT check is disabled in `supabase/config.toml`. Keep this configuration scoped to this function.
4. Verify with a staging asset whose bytes are in the private bucket and whose version has a trusted `verified_at` timestamp. Confirm a brand member can download it and that a different brand, a revoked member, and a signed-out user cannot obtain a link. Also verify that archived and unverified versions cannot produce links and that a previously issued link expires after 60 seconds.

A newly configured brand may have no versions. Uploading media, recording new versions and verifying their contents will be handled by a later production service.

## Private media ingestion

After the Phase 2 schema is present, manually apply [202611300002_phase_2_media_ingest.sql](../supabase/migrations/202611300002_phase_2_media_ingest.sql) once in V2 staging. This is a new migration added after the combined handoff. Keep the private bucket and direct Storage permissions as configured in the original schema.

Use the same `CFA_STUDIO_ORIGINS` setting as downloads and deploy `supabase functions deploy media-upload --project-ref YOUR_V2_STAGING_REF` from the repository root. Deploy `media-download` as well if it is absent. Hosted Edge Functions supply the server-only Supabase credentials. The browser requires only the existing publishable configuration.

The Media Library accepts JPEG, PNG, WebP, MP4 and WAV files up to 8 MiB. The server checks the file signature and SHA-256 digest. This acceptance check does not decode, scan or transcode media. New filenames are stored with metadata and object keys have generated identifiers. For an existing asset, a new version must use the same media category. Originals are immutable. A reserved version stays unavailable for download until the upload succeeds and the server finalizes its record. Retry with the same file in the same open form to reuse the reserved version. Interrupted uploads may leave a pending version, which remains private and should be reviewed before any retention cleanup.

In staging, upload an image, upload a second version, and download both. Compare their bytes or checksums with the originals. Confirm the browser has no direct upload grants. Check that a viewer and an unrelated tenant cannot upload into a brand and that a different media category cannot be added as a new version.

## Storyboard and blueprint versions

After the Phase 2 schema is present, manually apply [202611300003_phase_2_blueprint_versions.sql](../supabase/migrations/202611300003_phase_2_blueprint_versions.sql) once. This migration is also newer than the combined handoff.

Open an active project and choose **Open storyboard**. Scene edits can be saved as immutable draft versions. A manager or reviewer can mark an exact, previously saved version as reviewed, producing a separate immutable snapshot with the same content hash. Earlier versions are available for comparison. A concurrent save from another session is detected and the browser retains the current edits while reporting the conflict.

Generation workers are still pending. When connected, they must take an explicit reviewed blueprint ID and resolve ordered scenes from that version. Draft edits and a newer storyboard version never replace a version already selected for production. The current editor saves on request. Autosave remains pending.

## Timeline versioning and raw master review

After the Phase 2 media and timeline tables are present, manually apply [202611300004_phase_2_timeline_versions.sql](../supabase/migrations/202611300004_phase_2_timeline_versions.sql) once. Redeploy the existing `media-download` Edge Function to staging for signed raw MP4 preview.

In an active project, open **Timeline**. Select a verified raw MP4 master and set a language code such as `te`, `hi`, or `en`. Add clips to the video, narration, dialogue, music, effects, ambience, subtitle, text, and branding tracks. Edit timeline positions and trim ranges, split a clip at its midpoint, adjust volume and transition settings, and use undo, redo, and zoom. Saving creates a new timeline version. Load an earlier version to start a language variant with the same raw master. The picker shows the 100 most recent verified media versions and recent timeline history shows up to 30 saved versions.

Raw preview plays the selected MP4 through the private download service. It does not composite the edited tracks. Waveforms, mixed playback, and export creation are still pending.
