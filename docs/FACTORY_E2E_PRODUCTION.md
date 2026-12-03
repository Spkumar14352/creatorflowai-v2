# Integrated provider-free production verification

```bash
CFA_RENDER_FONT_TE=/path/to/NotoSansTelugu-Regular.ttf \
CFA_8C_EVIDENCE=/path/to/disposable/evidence npm run test:factory-production
```

The test uses a disposable PGlite schema loaded with the actual migrations and real FFmpeg and FFprobe. It creates a series, Vault source, approved topic, episode, project and related workflow draft. It saves and reviews the production storyboard, registers verified metadata for locally generated MP4 and WAV fixtures, prepares and approves the hashed plan, and verifies cancellation by approval revocation before claim. After replacement approval, it uses the actual timeline and render queue RPCs and passes the claimed plan into the same renderer used by the production worker. It registers the resulting local bytes through the media and render lifecycle RPCs and records the normal final Approval Center decision. The fixture validates duration, video geometry, audio presence, subtitle text, duplicate queue requests and tenant isolation. The fixture copies bytes through the local filesystem. Hosted Storage, the HTTP worker entry point and signed download delivery require separate operator verification.

The local artifact is a six-second 720×1280 MP4 with synthetic audio and Telugu subtitles. It has SHA-256 `96f5132eaba27737f77146513d13685421579325a1ae14799dbc809e42070a4b`. The optional evidence path also retains the generated SRT. CI uses only synthetic inputs.

## Provider acceptance

OpenAI managed text, OpenAI BYOK, local Ollama, Replicate image and video, and narration generation require separate operator-authorized runs using the existing services. No credentials, approved budget, local model or hosted acceptance environment were provided for these tests. Real provider verification remains blocked. The local render does not establish generation or publishing readiness.

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).
