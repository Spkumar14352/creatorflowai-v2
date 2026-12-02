# Media workers and configuration

Run trusted Node 24 workers with FFmpeg and FFprobe on the PATH. On Windows install FFmpeg from a verified distribution, add its `bin` directory to PATH, and check `ffmpeg -version` and `ffprobe -version` in PowerShell. On Debian or Ubuntu use the distribution `ffmpeg` and `fonts-noto-core` packages. Verify the `drawtext`, libx264 and AAC capabilities. Install Noto fonts for the intended languages and select their trusted local TTF paths.

## Windows PowerShell

Set variables in the trusted worker shell or use a service secret store. The service key must only exist on the worker and trusted server endpoints.

```powershell
$env:SUPABASE_URL = "https://STAGING_PROJECT_REF.supabase.co"
$env:CFA_RENDER_PROFILES = "landscape-720,portrait-720"
$env:CFA_RENDER_FONT = "C:\Fonts\NotoSans-Regular.ttf"
$env:CFA_RENDER_FONT_TE = "C:\Fonts\NotoSansTelugu-Regular.ttf"
$env:CFA_RENDER_FONT_HI = "C:\Fonts\NotoSansDevanagari-Regular.ttf"
$env:CFA_RENDER_FONT_TA = "C:\Fonts\NotoSansTamil-Regular.ttf"
node workers/media-processing.ts
node workers/timeline-render.ts profile-claim
```

Inject `SUPABASE_SERVICE_ROLE_KEY` into the same environment using your credential store. Use the same commands on a trusted Linux host with Linux font paths. For legacy queue jobs retain `node workers/timeline-render.ts claim`. Run each command on a scheduler using one invocation at a time for each worker process. Jobs have a database lease and bounded local decode/encode time. Use an isolated service account, filesystem and network egress, and supervise aggregate CPU, memory, concurrency and temporary disk. Keep legacy heartbeat monitoring and record separate logs for these commands. Phase 7B does not add a dedicated heartbeat, host enforcement or autoscaling.

## Operator gates

- After staging measurement, enable only suitable `media_render_profiles` rows by ID in SQL Editor. For example, `update public.media_render_profiles set enabled=true where id='portrait-720';` Then include the vetted ID in `CFA_RENDER_PROFILES` on the matching worker. Disable the row to stop new requests and claims. Inspect the queue before changing it.
- Configure a private `cfa-private-media` bucket with a measured explicit file size limit no greater than 64 MiB. Confirm the Storage plan's own upload tier. On the new Edge Function set `CFA_ENABLE_RESUMABLE_MEDIA=true`, `CFA_STUDIO_ORIGINS`, and `CFA_STORAGE_TUS_ENDPOINT=https://STAGING_PROJECT_REF.storage.supabase.co/storage/v1/upload/resumable` after verifying the same-project direct Storage hostname. Deploy the updated `media-download` and `media-upload` code for compatibility.
- After approving quotas, enable selected staging workspaces in `media_upload_policies`. Example for one active reservation with 256 MiB total allowance: `insert into public.media_upload_policies(workspace_id,max_asset_bytes,max_active_bytes,max_workspace_bytes) values ('WORKSPACE_UUID',67108864,70254592,268435456);` Quotas apply to this path. Existing upload, generation and export paths have their own limits and can still grow recorded usage. Review total usage and expenses before broad rollout.
- Keep all secrets out of `VITE_*`. If hosted TUS fails, disable the Edge flag and inspect authorization, Storage policy, actual file limits and direct domain. If a render or upload exhausts retries, retain original media and inspect lease state before retry or manual reconciliation.

Phase 7E supplies an optional supervisor and disabled-by-default five-minute profile. See [worker deployment](WORKER_DEPLOYMENT.md) and [performance evidence](PERFORMANCE_BENCHMARKS.md).
