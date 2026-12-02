# Phase 7B media processing and rendering

Phase 7B adds a gated direct-to-Storage TUS workflow, streamed source validation, versioned media metadata, generated previews, interactive timeline playback, subtitle import and export, immutable render plans, leased profile renders and bounded verified MP4 packages.

| Capability | Previous | Phase 7B status |
| --- | --- | --- |
| Browser media upload | Buffered 8 MiB workflow | Existing 8 MiB workflow remains. MP4 and WAV can use gated TUS, with a 64 MiB ceiling and verified bucket configuration. Hosted TUS remains pending. |
| Media validation and previews | Signature and checksum | Resumable media is decoded and probed before registration. Short video gets an independently hashed proxy, video gets a poster, and supported audio gets a 64-bin waveform. |
| Output shapes | 1280 × 720 at 24 fps | Landscape 720p and 1080p, portrait 720p and square 720p at 24, 25 or 30 fps. Operator enablement after staging benchmarks. |
| Duration and render inputs | 90 seconds, 24 clips and 8 MiB per input/output | Same verified ceiling. Larger verified assets remain usable in the library and preview. Long-form rendering and segmented checkpoints are pending. |
| Editing and subtitles | Per-track clips and midpoint split | Playhead split, duplication, approximate mixed playback, SRT and WebVTT import/download, plus existing undo/redo and immutable versions. |
| Exports | Verified MP4 download | Verified MP4 download plus a bounded ZIP with authorized video, available subtitle tracks and checksum manifest. |
| Recovery | Manually resumed processing export | New profile jobs use capability matching, atomic leases, expired-lease recovery, a verified output checkpoint, and explicit reconciliation state. |

## Manual migration and staging

1. Confirm the V2 staging project and its actual migration history. Run [production_preflight.sql](../supabase/tests/production_preflight.sql) and [media_rendering_preflight.sql](../supabase/tests/media_rendering_preflight.sql). Confirm the Phase 7A migration and an existing private `cfa-private-media` bucket. Before Phase 7B, its five new table markers are expected to be missing.
2. When approved, apply [202612020002_phase_7_advanced_media_rendering.sql](../supabase/migrations/202612020002_phase_7_advanced_media_rendering.sql) once in its entirety. Rerun the media preflight and confirm that the Phase 7B relations are present, RLS is enabled, and direct browser reads are denied. Preserve applied history. A combined schema replay is for an empty database.
3. Stage the changed Edge Functions and workers using [worker setup](RENDERING_WORKER_SETUP.md). Verify deployment before enabling any new profile or workspace upload allocation. New profiles default disabled and the migration provisions zero upload allocations.
4. Run the hosted [staging checks](STAGING_ACCEPTANCE.md#phase-7b-media-and-rendering) before approving broad access.

## Current limits

The working render engine uses one verified visual master and ordered existing video, image, audio and text layers. It supports the existing cut and fade semantics and bounded clip gain. Crossfades, independent secondary video tracks, full drag-and-drop and trim handles, advanced effects/ducking, segmented long-form rendering, 4K and 60 fps remain pending. Published files use a low-bitrate MP4 preset and are not evidence of native 1080p source quality. Standalone audio exports and large streamed ZIPs are pending. Existing publishing restrictions and exact-version approval boundaries still apply.

See the [media architecture](MEDIA_PROCESSING_ARCHITECTURE.md), [worker setup](RENDERING_WORKER_SETUP.md), and [benchmarks](RENDER_BENCHMARKS.md).
