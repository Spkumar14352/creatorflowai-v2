# Phase 9 disposable media acceptance

Run `CFA_RENDER_FONT_TE=/path/to/NotoSansTelugu-Regular.ttf node supabase/tests/studio_variants.integration.mjs`. Set `CFA_9_EVIDENCE` to retain outputs. Requires Node 24, FFmpeg and FFprobe. The local fixture uses disposable PGlite, real worker composition functions, verified metadata for local files, and existing exact Approval Center decisions.

- Repurposing produces one three-second portrait fit variant and one three-second square crop variant from different portions of the same six-second input. It tests duplicate submission, revoked review, and explicit retry after cancellation.
- Dubbing produces two independent six-second language MP4s from one verified visual master and separate synthetic narration WAVs and manually authored captions.
- Product promotion imports a synthetic product, pins its images, uses a zero-credit campaign draft, creates editable carousel and SEO revisions, and renders a six-second promotional MP4 and JPEG thumbnail. Browser fixture tests the existing carousel renderer's ZIP export separately.

The evidence manifest records each output checksum, measured render and derivative-registration time, dimensions, duration, size and final review ID. Timings apply to the local fixtures. The fixtures do not establish hosted throughput, live generation or Storage performance.
