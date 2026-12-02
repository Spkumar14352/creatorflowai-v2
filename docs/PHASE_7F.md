# Phase 7F — Staging acceptance and controlled launch

The implementation adds opt-in staging access controls, a workspace project limit, a worker and doctor environment identity check, a read-only hosted smoke command, and an Admin view of beta configuration and outstanding evidence. The capability register records the implementation and verification states separately. Supabase workspace and brand roles still determine access within an eligible account.

| Release | Decision | Required evidence |
| --- | --- | --- |
| Controlled private beta | Blocked | Hosted Auth, tenant isolation, private Storage, worker reliability, one approved hosted topic-to-export artifact, support and recovery, and approved tester policy |
| Public beta | Blocked | Private beta sign-off, approved registration policy, measured capacity, accessibility, legal/privacy, support and incident response |
| Commercial production | Blocked | Public beta sign-off, authorized merchant, approved pricing and entitlements, financial isolation, tax/legal, hosted backup and restore, monitoring and explicit commercial approval |

Use the [installation guide](PRIVATE_BETA_SETUP.md), [configuration inventory](RELEASE_CONFIGURATION.md) and [hosted acceptance record](HOSTED_ACCEPTANCE_EVIDENCE.md). Review the [capability register](release-capabilities.json) before enabling any optional integration. See the [commercial checklist](COMMERCIAL_LAUNCH_CHECKLIST.md) and [rollback plan](RELEASE_ROLLBACK.md) for operator ownership.

The baseline is Git revision `db58ec3602fa8913afae23793a84ec20b66be37e`, with Phase 7E baseline [CI run 46891588113](https://github.com/Spkumar14352/creatorflowai-v2/actions/runs/46891588113).

## Verification on 2 December 2026

| Check | Observed local result |
| --- | --- |
| Install, lint, unit tests, TypeScript and Vite build | Passed. Vitest ran 86 tests in 23 files. |
| Database suites | Passed on disposable databases, including fresh increments, the combined baseline followed by increments, tenant and role isolation, beta eligibility/revocation and financial authorization. |
| Worker and release configuration | Five tests passed. Doctor reported Node 24, npm, FFmpeg, FFprobe and a configured Telugu font. Hosted Supabase configuration was absent and the local Ollama service was unavailable. |
| Browser and accessibility | Synthetic desktop and mobile browser flows passed, including unauthorized admin denial. Axe reported zero configured-rule violations on sign-in and projects. |
| Render and resumable transfer | FFmpeg produced a 3-second, 720×1280, 25 FPS Telugu-subtitled fixture. The MP4 SHA-256 is `1193e14d1b3b782648695ae2fea8c9aa76f0c831125630d7b845aacea4d8e166`. The 13 MiB TUS fixture resumed at its acknowledged 6 MiB offset and matched SHA-256. |
| Concurrency and recovery | Disposable PostgreSQL 17.12 passed nine races, including the beta quota and financial replay. The restore took 3.7 seconds in the local fixture and matched the backup checksum and wallet, recovered the synthetic vault value and denied a cross-tenant read. |
| Security verification | Changed Edge entrypoints passed Deno type checks. The tracked/build artifact scan passed and npm audit reported zero vulnerabilities. |
| Hosted acceptance | Read-only runner returned Blocked before network checks. Hosted application flows, private Storage, financial isolation, provider calls, persistent hosts and hosted recovery remain unverified. |
