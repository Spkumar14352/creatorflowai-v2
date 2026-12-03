# Phase 8C.2 delivery

| Capability | Previous path | Current path |
| --- | --- | --- |
| Script and storyboard | Human-authored or independent studio work | Episode-scoped requests use existing managed, BYOK and local text adapters. Returned scripts can be reviewed by checksum. A storyboard request pins a selected approved script, and its editable scene JSON saves as an unapproved storyboard revision. |
| Scene production | Preassembled visual master | Attach one verified still or MP4 to every scene of the exact reviewed storyboard. Existing completed generation jobs can supply matching scene assets. Manual uploads remain supported. |
| Narration | Verified WAV upload or existing studio result | Pins a verified WAV version and can associate an exact completed Audio Studio job. Scene-level speech assembly is still unavailable. |
| Rendering | Standard render of a supplied master | Existing renderer composes ordered scenes and saves a reusable visual master, then applies the approved narration and subtitle cues. The supplied master path remains supported. |
| Production package | MP4, SRT and checksum | Verified MP4, raw master, extracted JPEG thumbnail, SRT and WebVTT, SEO revision, caption text, citations and checksum-linked artifact manifest. Required missing assets or approvals keep the package incomplete. |
| Thumbnail and metadata automation | Existing standalone tools | Generates a real frame thumbnail that can be separately approved. Branded Thumbnail Studio composition and automatic title or metadata drafting remain manual. |
| External acceptance | Hosted blocked | No live AI, hosted signed delivery or configured worker acceptance was run. |

See [AI execution](FACTORY_AI_EXECUTION.md), [scene assembly and SQL setup](FACTORY_MULTI_SCENE_ASSEMBLY.md), and [package workflow](FACTORY_PRODUCTION_PACKAGE.md). This work does not authorize recurring paid generation or external publication.
