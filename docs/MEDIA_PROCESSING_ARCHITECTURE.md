# Media and render architecture

## Upload and verification

The small-file endpoint continues to process approved MP4, WAV, PNG, JPEG and WebP up to 8 MiB. The gated resumable Edge Function authenticates with Supabase Auth, verifies the approved request origin and private bucket size, and calls a service-only allocation RPC that rechecks current workspace and brand membership. A workspace row lock serializes allocations. Each outstanding session holds 67 MiB for the enforced 64 MiB bucket envelope and at most 3 MiB of derivatives. Larger provider-global limits are never assumed. The upload session pins size, MIME, actor and a unique canonical object path. Browser uploads are direct TUS in 6 MiB chunks with a path-bound signed authorization. Browser storage may retain a resumable URL and fingerprint. It must not retain the signing credential. On pause the server keeps the acknowledged offset. Resuming requests a fresh token and takes the original file prefix into account.

The control endpoint queues validation only after Storage reports the object at the declared size. The worker streams bytes into a private temporary directory, bounds length, computes SHA-256 in chunks and checks the file signature. FFprobe collects stream and container metadata. The worker decodes the complete selected streams before registering a verified version and checks the current role again during finalization. A worker crash can be retried after lease expiry. Interrupted, cancelled, expired or rejected objects remain private and their quota stays held until supervised cleanup. When a session has expired and all issued Storage tokens have expired, an authorized operator can confirm no worker is validating, remove only the exact failed/cancelled/expired object and its derivatives, and record the session as `purged`. Never purge a ready session or registered version.

| Workflow | Formats |
| --- | --- |
| Legacy upload | MP4, WAV, PNG, JPEG, WebP via the existing signature and size checks |
| Resumable upload | MP4 with H.264 video and optional AAC audio, PCM WAV with 16-bit or 24-bit samples |
| Derived media | PNG poster, optional H.264/AAC MP4 proxy, downsampled numeric audio peaks |
| Render input | Existing verified MP4, WAV, PNG, JPEG and WebP within render limits |
| Video output | H.264/AAC MP4, including existing reusable raw master and new mixed profiles |
| Subtitles | Plain-text SRT and WebVTT with millisecond timestamps, plus worker-burned Unicode text |

Resumable verification limits are 600 seconds, video dimensions up to 1920 × 1080 or its rotation, and at most one video and one audio stream. Source nominal and average frame rates remain recorded separately. The worker does not treat equal reported rates as proof of CFR. Short video of at most 60 seconds can have a full-length proxy. Derivative bytes and SHA-256 are pinned inside verified version metadata and separately stored in the private namespace. The download handler checks current access and permits only the requested canonical source or registered derivative. Signed links expire after 60 seconds. The final renderer uses pinned original source bytes.

## Timeline and render

An immutable plan binds brand, project, exact timeline revision, raw master, language, requested actor, clips, source checksums and output settings. Database grants prevent customer mutation of plans and leases. Legacy workers claim only legacy exports. New workers claim one compatible profile at a time and must hold the current lease to report stages and finalize an export. The worker checks the plan hash, streams the pinned sources, checks available disk and emits real stage transitions. It constrains FFmpeg protocols/demuxers, clip count, encoder settings and process time. It checks the final duration within 0.2 seconds, frame rate, dimensions, H.264/AAC streams, size, SHA-256 and complete decode. The existing private asset registration and approval workflow determine which exact artifact can be reviewed or downloaded.

The browser preview synchronizes active video/image layers, audio and text to the current playhead. It is approximate. The worker applies visual, audio and text layers according to the saved revision. The package operation verifies authorization, size and checksum for each included MP4 before assembling a bounded browser archive. It lists unavailable optional files explicitly. Larger archives, additional codecs, segmented checkpoints and worker-generated draft previews are pending.
