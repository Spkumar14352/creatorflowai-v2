# Phase 8C production orchestration

| Capability | Before | Delivered and remaining |
| --- | --- | --- |
| Production plan | Episode and zero-credit agent draft | Immutable short-production revision with exact storyboard, script, scene timing, profile, source version hashes and review history. |
| Production checkpoints | Storyboard review and existing export approval | Exact-hash plan approval covers the script and selected assets. Latest reviewed storyboard and current authorization are rechecked at dispatch. Individual typed reviews for every production task remain pending. |
| Timeline and rendering | Independent manual timeline and render queue | The approved plan assembles subtitle and narration tracks over a supplied visual master, saves a normal timeline, and queues the existing renderer. |
| Technical QA | Existing FFmpeg validation | Factory output also checks approved duration. Actual output registration, checksums and Approval Center remain authoritative. |
| Production package | Independent studios and downloads | Verified MP4, SRT and a checksum manifest. Automatic thumbnail, SEO, raw-master construction and staged publishing-draft preparation remain pending. |
| Agent execution | Deterministic tasks and authorized independent AI jobs | The existing workflow remains attached to the episode. Provider jobs are available through established studios with their separate approval and budget paths. The new path does not automatically execute Scriptwriter, Storyboard, image, video or narration providers. |
| Hosted readiness | Phase 7F evidence blocked | Hosted verification and credentials remain unavailable in the development workspace. The staging workspace opt-in is separate from the release gates. |

This is a working provider-free, human-assisted production path for short episodes, with remaining 8C work listed above. Phase 9 requires separate direction.

See [architecture](FACTORY_PRODUCTION_ORCHESTRATION.md), [checkpoint rules](FACTORY_CHECKPOINTS.md), and [integrated test](FACTORY_E2E_PRODUCTION.md).

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).
