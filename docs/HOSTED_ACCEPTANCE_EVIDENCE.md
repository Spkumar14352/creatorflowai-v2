# Hosted acceptance evidence

The read-only runner was executed locally. It returned **Blocked** because this workspace lacked an authorized V2 staging origin, matching database identity and credentials. No hosted checks, third-party calls, charges or external publications were performed. Local fixtures provide separate evidence.

Use one row per check and attach redacted operator evidence to the staging ticket. Record the release commit and deployment IDs, UTC or offset timestamp, expected behavior, observed behavior, outcome (Passed, Failed, Blocked, Not run, Not applicable), evidence reference, blocker and reviewer. Keep credentials, email addresses, customer data and signed URLs out of the register.

| Check | Expected hosted evidence | Hosted result |
| --- | --- | --- |
| Migration, Auth and beta access | Migration and role inventories, enabled hook, correct email confirmation and recovery redirects, invite-only settings, rejection of unknown, expired and revoked accounts with cached tokens | Blocked by staging access |
| Tenant and role isolation | Multiple workspaces and roles; direct REST and Edge checks show denied reads/writes, review, billing, administration and publishing across tenants | Not run |
| Private Storage | Authorized upload and download, foreign-brand denial, verified type/size/checksum, expiring signatures, resumable transfer and recovery, object bucket remains private | Not run |
| Topic to approved export | Complete provider-free staging scenario below; playback, subtitles, audio, checksum, exact export approval and download | Not run |
| Rendering and capacity | Run the approved standard and opt-in five-minute profiles separately. Measure queue latency, memory, CPU, temp bytes, recovery, lease, private upload and output registration using staging limits. Record profile and language. | Not run |
| Worker deployment | Dedicated Windows and persistent hosts; capture exit, restart, lease expiration/recovery, metrics and worker build | Not run |
| Managed AI and BYOK | Verify each capability/model, token scope, immutable quote and ledger, one authorized bounded test, terminal output or explicit failure, and credit reconciliation | Not run |
| Ollama | Operator-owned model and verified scoped host; check real inference, register output, and test offline and token-revocation cases | Not run |
| Private publishing and analytics | Explicitly authorized private test channel and asset, OAuth state/replay, resumable acknowledgments, verified privacy and provider ID, and real metrics once available. Preserve pending if no platform measurement exists. | Not run |
| Test checkout and subscriptions | Physically separate staging only, test merchant and keys, approved catalog, signed webhooks, failed/duplicate/replayed/out-of-order events, cancellation/reconciliation and cross-workspace denial | Not run |
| Backup and recovery | Independently restore an encrypted staging backup into an isolated target, verify DB and private artifact checksums, RLS, Auth, and actual recovery time/data loss | Not run |
| Accessibility and language | Desktop/mobile keyboard and screen reader review, error focus, System/Light/Dark, and reviewed Telugu, Hindi and Tamil playback and readability | Not run |
| Support, privacy and incident response | Approved contact and coverage, tester data and deletion policy, issue/escalation exercise, rollback rehearsal and explicit gate decision | Not run |

## Provider-free topic-to-export procedure

Use authorized sources and synthetic or explicitly authorized media for a 30–60 second Telugu educational clip. Record the project and exact content version identifiers in the restricted staging ticket.

1. Sign in with the approved test account. Create a workspace, brand and project. Save the topic, verified research links and draft script.
2. Save and review the exact storyboard revision. Upload authorized visual media and narration. On the timeline, save the Telugu subtitle cues and verify the audio and source linkage.
3. Submit the approved standard render profile, record its queue job and have the approved staging worker process it. Capture reported terminal status, duration, frame size, audio and file checksum. Play the private MP4, check spoken audio and Telugu subtitle glyphs.
4. Submit and approve the exact export version with an authorized reviewer. Download it through Export Center and verify SHA-256 matches the worker registration. Confirm an unrelated workspace is denied access.
5. Keep artifact storage private. Log the reviewer and any deviations. A manual/provider-free workflow does not establish real AI capability acceptance.

For the optional `landscape-1080-5m` test, use the existing profile flag and independently confirm the 300-second, 1080p, 24 FPS, 24-clip, 64 MiB per-source, 256 MiB aggregate and 32 MiB output ceilings.
