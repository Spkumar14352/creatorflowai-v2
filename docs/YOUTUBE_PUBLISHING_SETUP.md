# YouTube publishing and analytics setup

Use the dedicated V2 staging Google OAuth project and its exact redirect, PKCE and consent configuration in [Phase 5B](PHASE_5B.md). Analytic access has separate consent. Review quota, OAuth verification, eligible channels and any unverified project's private-only restrictions directly with Google. Supply `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `CFA_GOOGLE_REDIRECT_URL`, `CFA_PUBLISHING_VAULT_KEY` on the trusted worker. Enable `CFA_ENABLE_YOUTUBE_WORKER=true` only on the agreed environment. Configure analytics using [Phase 5D](PHASE_5D.md).

Approve the exact export and supported metadata, then schedule it in Publishing Studio. The trusted worker validates storage path, source SHA-256, available disk and MP4 structure before each outbound chunk. The large preview verifies the checksum incrementally. Durable status records the offset acknowledged by the provider, not an inferred percentage.

```bash
node workers/publishing.ts claim
node workers/publishing.ts poll
node workers/publishing.ts resume JOB_UUID
```

Schedule `claim` for due work and `poll` for uploading and processing. Use `resume` for an operator-reviewed stuck job. Recover the existing encrypted session, never initiate another upload to recover an ambiguous submission. A lost or expired session with unknown provider acceptance needs manual reconciliation. Operator recovery must not bypass expired or revoked approval.

The default worker and database limit is 8 MiB. To test a larger verified file, use a decoded private MP4, confirm the workspace's verified paid test plan includes `extendedYouTubeTestUpload`, and agree a ceiling within measured Storage and worker capacities. The operator then adjusts both `publishing_provider_config.max_upload_bytes` for YouTube and `CFA_YOUTUBE_MAX_UPLOAD_BYTES`. The code ceiling is 64 MiB, with private visibility required for larger test uploads. The worker re-downloads and verifies the exact source each invocation, which increases storage bandwidth.
