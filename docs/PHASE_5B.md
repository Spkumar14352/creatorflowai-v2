# Phase 5B social publishing

Social Publishing Studio at `/publishing` connects YouTube accounts, lists eligible MP4 exports, prepares drafts, schedules authorized jobs and displays processing history. Reviewers approve the exact YouTube metadata and artifact together in Approval Center. Use **Open publishing** in Export Center and follow the review link. Saved SEO metadata can be imported before submitting that review. To change approved publishing metadata, submit a new review. The publishing page previews the private file after checking its SHA-256 digest.

Planner links each eligible item to a publishing record. Schedule times are stored as UTC instants alongside the chosen IANA time zone. The worker sets the Planner item to Published only after confirming the associated public or unlisted video. A processed private staging upload has its own status.

## Platform readiness

| Platform | Code and environment status |
| --- | --- |
| YouTube | OAuth, resumable MP4 upload and processing verification implemented. Default is Not configured. Requires private staging acceptance. Public and unlisted uploads require separate project verification and explicit enablement. |
| Instagram and Facebook | Disabled. Official Meta account eligibility, scopes, content endpoints, media delivery and app review could not be verified in this environment. |
| TikTok and LinkedIn | Disabled pending integration validation. |

Google API contract reviewed on 1 December 2026 against the official [YouTube discovery definition](https://github.com/googleapis/google-api-go-client/blob/main/youtube/v3/youtube-api.json) and [Google OAuth client implementation](https://github.com/googleapis/google-auth-library-nodejs/blob/main/src/auth/oauth2client.ts). Runtime staging must verify the [resumable upload protocol](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol), [videos.insert restrictions for unverified projects](https://developers.google.com/youtube/v3/docs/videos/insert) and the project's [OAuth consent and production access](https://developers.google.com/identity/protocols/oauth2/web-server). Direct developer documentation hosts were blocked from this workspace.

## Database and authorization

Run the read-only [publishing preflight](../supabase/tests/publishing_preflight.sql) in the **CreatorFlowAI V2 staging** SQL Editor. Confirm the existing job and credential tables, Planner, the exact-review function, and the reviewed metadata and export columns are present. The Phase 5B worker function and `authorized_by` should be absent before this migration. If prerequisites are missing, reconcile the previously applied migrations before continuing.

Apply the contents of [202612010005_phase_5_social_publishing.sql](../supabase/migrations/202612010005_phase_5_social_publishing.sql) once, after `202612010004_phase_5_exact_reviews.sql` and its dependencies. Use the manual SQL Editor workflow. Keep the original combined SQL out of this upgrade. The incremental migration runs in a transaction. If it errors, preserve the error output and resolve the prerequisite or schema drift before retrying. Stop the worker and disable provider readiness before troubleshooting a deployment with jobs in progress. Preserve job, approval and attempt records for reconciliation.

Rerun the preflight. Both Phase 5B markers should now be present. Check that browser roles have no credential, state or attempt grants and that client roles cannot write worker state. These additional queries are read-only after installation.

```sql
select platform, readiness, private_only from public.publishing_provider_config;
select has_function_privilege('authenticated','public.cfa_claim_publishing(uuid)','EXECUTE') as browser_can_claim,
       has_function_privilege('service_role','public.cfa_claim_publishing(uuid)','EXECUTE') as worker_can_claim,
       has_table_privilege('authenticated','public.social_credentials_refs','SELECT') as browser_can_read_secret;
```

Expected before configuration: no readiness row, false, true and false. Brand managers and publishers must have workspace membership. OAuth state is short-lived and consumed once. The Google callback requires its bound browser cookie and verifies scopes and channel identity. The database guards same-brand destinations and exact approvals. Only service-side calls change worker states. Credentials and upload session references are encrypted with distinct associated-data contexts. The worker fetches from the private bucket, validates checksum and media, and gates external submission on current authorization and approval.

## Staging configuration

1. Enable YouTube Data API v3 in a Google Cloud project. Configure the OAuth consent screen and add the authorized staging users where required. Create a Web application OAuth client.
2. Register the exact HTTPS redirect `https://<staging-project>.supabase.co/functions/v1/publishing-oauth/callback`. Set that same URL in `CFA_GOOGLE_REDIRECT_URL`. Set `CFA_PUBLISHING_RETURN_ORIGIN` to the exact HTTPS staging frontend origin and include it in `CFA_STUDIO_ORIGINS`.
3. Set `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and `CFA_PUBLISHING_VAULT_KEY` on both the Edge Function and trusted Node worker. Generate a unique 32-byte vault key via `openssl rand -base64 32` and store it in the staging secret store. Preserve it while encrypted credentials or upload sessions exist. The worker also requires `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Supabase provides the Edge Function with its project and Auth credentials. Never put these secrets in `VITE_*`.
4. After staging deployment is authorized, deploy `publishing-oauth` with `supabase functions deploy publishing-oauth --project-ref <staging-project-ref>`. The handler authenticates browser operations itself. Its public callback performs browser/state validation and redirects only to the configured staging origin.
5. With the staging operator's authorization, set private development testing in SQL Editor.

```sql
insert into public.publishing_provider_config (platform, readiness, private_only)
values ('youtube', 'development_testing', true)
on conflict (platform) do update set readiness = excluded.readiness, private_only = excluded.private_only;
```

Google requests `youtube.upload` and `youtube.readonly`. Choose the intended YouTube channel during Google consent. When the authenticated response is ambiguous, connection is refused. Use separate consent flows to attach multiple verified channels to a brand. Disconnect removes the stored credentials. Revoke app consent in Google if required.

## Worker and recovery

Use Node 24 and `ffprobe` on a trusted host. Start with a small owned H.264 MP4 and an explicitly approved private upload. Set `CFA_ENABLE_YOUTUBE_WORKER=true` only on the authorized staging worker. Leave `CFA_YOUTUBE_ALLOW_NONPRIVATE` unset during testing.

```sh
node workers/publishing.ts claim
node workers/publishing.ts poll
node workers/publishing.ts resume JOB_UUID
```

Wire `claim` and `poll` to a trusted periodic runner, for example once per minute with process timeouts and secret injection through the host. `claim` processes one due job and `poll` checks known provider video IDs. Schedules start submission when due. Provider processing time determines when a video is ready. Check actual Google quota and worker hosting charges in the configured accounts before enabling unattended operation.

If interrupted, inspect the persisted job and safe failure code. Use `resume` for an existing job. It queries any saved upload session or known video before sending remaining bytes. If a session expired or its response was ambiguous, reconcile against the authorized YouTube channel before considering another attempt. Avoid creating a replacement when the remote outcome is unknown. After the worker begins upload, a revoked approval prevents further bytes at the next authorization gate but may be too late to prevent an already accepted submission. Remove any posted content through the authorized platform interface if needed.

## Verification and limitations

- Run `npm ci` and `npm run check`. For disposable database coverage, install `@electric-sql/pglite` in a temporary directory, point `CFA_PGLITE_MODULE` at its installed module directory, and run `node supabase/tests/publishing.integration.mjs` from the repository root. It applies SQL to in-memory PostgreSQL.
- Staging acceptance requires real consent, a verified small private export, a due job executed by the worker and a processed YouTube video ID verified against the connected channel. Test revocation, job cancellation and reconciliation. Promote readiness only after these checks. For nonprivate publishing verify project restrictions and scopes with Google, then explicitly set readiness to `available`, `private_only=false` and `CFA_YOUTUBE_ALLOW_NONPRIVATE=true`.
- Uploads are capped at 8 MiB and accept H.264 MP4. Vertical video is accepted with no prediction of YouTube Shorts classification. Custom thumbnail upload, native YouTube release scheduling, directly reviewed images and push notifications are unavailable in this batch. The Studio surfaces the latest persisted outcome and provides job history. Planner also shows the associated job status.
- No hosted migration, provider credentials, public release or live platform acceptance was exercised in this workspace.
