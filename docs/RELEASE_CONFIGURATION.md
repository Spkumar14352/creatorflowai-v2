# Release configuration

Record each environment's project reference, exact frontend origin, application commit, installed migration markers, Edge deployment revision, worker revision, provider mode and payment mode in the secure staging ticket. Keep local, V2 staging, V2 production and legacy inventories separate. Use a physically separate V2 staging Supabase project for all test financial activity.

| Surface | Configuration |
| --- | --- |
| Vercel staging build | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` from V2 staging, and the chosen staging branch/deployment protection. Vite reads these at build time. Rebuild if values change. |
| Supabase Auth | Exact staging site origin and approved confirmation/recovery paths. Invite-only and email confirmation for controlled staging. |
| Edge Functions | Supabase-provided server credentials and exact `CFA_STUDIO_ORIGINS`. Configure only approved function-specific secrets. |
| Hosted worker | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CFA_RELEASE_ENV`, `CFA_EXPECTED_SUPABASE_ORIGIN`; explicit `CFA_WORKER_LANES`, applicable feature flags, lane interval and concurrency from [worker deployment](WORKER_DEPLOYMENT.md). |
| Read-only hosted smoke | All hosted worker identity variables with `CFA_RELEASE_ENV=staging`, plus `CFA_HOSTED_ACCEPTANCE=read_only` and `CFA_STAGING_FRONTEND_ORIGIN`. |
| Rendering | FFmpeg, FFprobe, temporary-disk headroom, and `CFA_RENDER_FONT`, `CFA_RENDER_FONT_TE`, `CFA_RENDER_FONT_HI`, `CFA_RENDER_FONT_TA` as applicable. |
| Optional integrations | See the [capability registry](release-capabilities.json), provider runbooks and verified pricing/catalog settings. Default off until individually approved. |

Use the exact canonical Supabase origin `https://<project-ref>.supabase.co`, with the same project verified by the database marker. Hosted custom domains require a separate mapping review. Keep service-role keys, data-vault keys, OAuth secrets, provider credentials and Razorpay test keys in protected server configuration. On staging, restrict Vercel configuration to staging or its protected preview environment and check the built app uses the staging URL. The read-only smoke verifies a successful HTML response and the database marker separately; confirm the linkage in the browser network inspector.

Use `npm ci`, `npm run doctor`, and `npm run workers -- config` on the exact worker revision. For Windows configure a dedicated least-privilege service account and protected environment, then use `scripts/start-workers.ps1` and `scripts/worker-status.ps1`. Verify UTF-8 and fonts for Telugu, Hindi and Tamil; observe Ctrl+C shutdown, restart, FFmpeg availability and resource use. For a persistent Linux host use the existing [systemd deployment](WORKER_DEPLOYMENT.md) and validate its service account, file permissions, CPU/memory/disk ceilings, graceful stop, logging, restricted egress and crash recovery. No persistent or Windows host has been verified for Phase 7F.
