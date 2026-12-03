# Hosted staging acceptance

Run on a dedicated CreatorFlowAI V2 staging project with disposable identities, workspaces, assets and wallet events. Record project reference, migration versions, check results and timestamps, excluding secrets and personal records.

1. Confirm the project reference and currently applied SQL, then run [production preflight](../supabase/tests/production_preflight.sql) and [security preflight](../supabase/tests/security_preflight.sql). Map missing markers to the exact migrations and have the SQL approved. Follow the [manual install sequence](PHASE_7A.md).
2. In Supabase Auth URL Configuration, set the staging HTTPS Site URL and allow only specific callback paths on approved origins. Allow the exact recovery path `/reset-password` and root for email confirmation plus `/settings` for account changes. Use localhost only for approved local testing. Enable email confirmation and Secure Email Change, test SMTP delivery, expiration, invalid recovery links and password updates. Confirm token refresh, sign-out and signing out of other sessions within provider JWT lifetime.
3. Create staging-only Auth users and assign temporary platform roles using the Phase 6C bootstrap procedure. Test TOTP enrollment, invalid and expired codes, AAL1 denial, real AAL2 success, factor removal with step-up, stale MFA, revocation and an independent finance approver. Use the verified identity recovery process with authorized Auth operators if no verified factor is available. Do not send TOTP seeds or create unsupported recovery codes.
4. Create two workspaces with distinct brand roles. Try cross-workspace project, credential, wallet and media operations. Test wrong-recipient, expired, rotated, revoked and replayed invitations. Remove a member and verify the next protected read, mutation and signed URL request are denied. Separately confirm expiry of a previously issued signed URL. Confirm the bucket is private and scoped uploads verify checksum without changing the 8 MiB limit.
5. Configure a staging vault key version using server-only settings. Verify masked status, stale revision rejection, rotation and revocation with a testing credential kept outside browser storage and source control. Do not submit paid generation. Review Edge request logs and confirm invalid/expired tokens, wrong project issuer, untrusted origins, invalid OAuth state, callback replay, webhook signature failure, unsupported media and malformed/oversized bodies are denied. Record each deployed function version.
6. Use two independent database clients and synthetic wallet fixtures in staging. Race two eligible reservations against a balance and cap that can cover one. Verify one success, one rejection, a consistent ledger and no duplicate holds. Race revocation against a claimed job without external dispatch, then validate exact-version approval checks. Confirm refunds, webhook idempotency and reconciliation using test mode only and approved synthetic inputs.
7. Verify deployed response headers and CSP reports on sign-in, invite, admin, media and test checkout. Inspect worker network isolation, storage quotas, memory/CPU limits, lease recovery and secret injection. Keep live payments, production publishing and paid BYOK disabled. Record all blocked checks and obtain approval before promoting.

## Phase 7B media and rendering

1. Use the [media preflight](../supabase/tests/media_rendering_preflight.sql) before and after the approved incremental SQL. Confirm the bucket is private and has a measured explicit size ceiling.
2. Enable one test workspace policy and verify a bounded MP4 transfer larger than 8 MiB with the official Storage TUS endpoint. Pause after one chunk and resume after a page reload. Confirm the signed token is restricted to the allocated path. Confirm mismatched sizes, overwrite attempts, cross-tenant access and revoked membership cannot produce a verified version.
3. Run the media worker and verify exact bytes, metadata, proxy duration, poster and audio peaks. Confirm the source remains inaccessible until validation. Exercise failed and cancelled object cleanup under the configured quota.
4. Enable only a tested render profile, queue an approved fixture, interrupt its worker after claim and verify expired-lease recovery independently. Validate final artifact hash, playback, captions, package contents, queue states and approval linkage. Use realistic footage and measure host resources before opening additional profiles. Retain current publisher limits.

## Phase 7C AI execution

1. Verify the correct V2 staging project and run the [AI preflight](../supabase/tests/ai_execution_preflight.sql) before and after the reviewed migration. Check that browser roles cannot read worker tokens, job authorization records or wrapped credentials.
2. Test separate tenant roles, wrong/expired worker credentials, worker revocation, changed model/credential revision, expired leases, and invalid output using approved synthetic fixtures.
3. With separately approved live-test budgets, test one exact OpenAI BYOK prompt with a restricted account. Confirm no platform wallet movement and record only authoritative provider usage. In a configured local environment, verify installed Ollama model discovery, an outbound claim, a valid draft, and revoked worker behavior.
4. Test simultaneous paid workflow reservations with independent database clients. Verify one cannot exceed the same approved ceiling, and that release and settlement use the existing ledger. Test exact storyboard attachment, wrong project, wrong checksum and revoked reviewer.
5. Run a verified short-duration render and review in staging using independently authorized media. Keep unavailable providers, local tools and live publishing disabled.

## Phase 7D social and billing

1. Confirm the V2 staging database, installed Phase 7C schema and approved test merchant. Run the read-only social and commercial preflight before and after any approved migration.
2. Verify the existing private YouTube OAuth flow. Pause an approved upload after an acknowledged chunk, recover the existing session, and confirm exactly one channel video and correct Planner state. Revoke an approval before sending bytes and confirm it blocks dispatch.
3. Verify separate analytics consent and compare supported counters to the real staged channel. Confirm missing values are omitted and disconnect follows the existing retention controls.
4. In an independently approved Razorpay test account, verify immutable catalog terms, subscription authorization, authoritative activation, first and subsequent paid cycles, stale observation handling, duplicate webhook deliveries, and terminal status. Check the existing wallet records once per verified payment. Confirm a browser redirect and malformed invoice grant zero credits.
5. Require independent Meta account, app review and API contract acceptance before exposing any controls. Keep live commercial billing and social publishing gated.

## Phase 7E release acceptance

Run the production and readiness preflights in V2 staging. Verify the scheduler's exclusive lane leases with independent operator processes, confirm sanitized logs, and test bounded shutdown and recovery. Verify a five-minute render only on an explicitly enabled host with the approved private storage limits. Repeat the full hosted user journey, using fixture content and separately authorized provider tasks. Run a staged backup and restore with managed Auth, private Storage and ledger checks. Record outcomes against the [release gates](RELEASE_ACCEPTANCE.md).

## Phase 7F

Install [private beta controls](PRIVATE_BETA_SETUP.md) only in V2 staging and record the provider-free topic-to-export result in [hosted evidence](HOSTED_ACCEPTANCE_EVIDENCE.md).

## Phase 8

Use the [AI Shortcut Telugu procedure](AI_SHORTCUT_TELUGU_TEMPLATE.md) for the operator-run provider-free walkthrough, then verify [scheduler configuration](FACTORY_SCHEDULER.md) separately.

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.

## Phase 9

See the [Phase 9 capability matrix](PHASE_9.md) and the [staging workflow](CAMPAIGN_WORKFLOWS.md). Hosted release gates remain in force.
