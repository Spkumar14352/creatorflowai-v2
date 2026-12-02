# Phase 7C AI execution

Phase 7C adds operator-gated OpenAI text BYOK, optional outbound Ollama workers, an Assistant workflow credit cap, and an exact reviewed-storyboard checkpoint. Existing platform-managed OpenAI and Replicate jobs retain their separately authorized offers and existing financial reconciliation.

| Execution mode | Implemented scope | Readiness |
| --- | --- | --- |
| Platform-managed | Existing OpenAI Assistant and verified Replicate scene, image and narration jobs. Workflow attribution for paid Assistant script and scene drafts. | Regression-tested locally. Existing staging model and pricing gates apply. |
| BYOK | OpenAI structured text, including script, scene and translation drafts. Explicit approval and a pinned workspace credential revision. | Code and disposable tests ready for review. Operator flag, verified credential, eligible model and hosted provider acceptance required. |
| Local | Outbound workspace-scoped worker with Ollama installed-model discovery, structured text and validated drafts. | Adapter and database fixtures tested. Real installed model, hardware and hosted Edge acceptance pending. |
| Unavailable | Replicate BYOK, Gemini, ComfyUI, transcription, new voice providers, autonomous end-to-end media agents and series automation. | Disabled. |

## Install and verify

1. Confirm the intended V2 staging project. Run [production preflight](../supabase/tests/production_preflight.sql), [media preflight](../supabase/tests/media_rendering_preflight.sql), and [AI preflight](../supabase/tests/ai_execution_preflight.sql). Phase 7C markers are expected to be missing before this migration.
2. After approval, apply [202612020003_phase_7_ai_execution_local_workers.sql](../supabase/migrations/202612020003_phase_7_ai_execution_local_workers.sql) once and rerun the AI preflight. Browser table reads should be denied for the new private tables. Keep the existing Phase 7B limits. Start with all workspace execution policies disabled.
3. Follow the [BYOK configuration](BYOK_EXECUTION.md) or [local worker setup](LOCAL_AI_WORKER_SETUP.md). Verify the corresponding staged endpoint and model before enabling the workspace. Roll forward on errors and disable the affected workspace policy or operator flag while investigating.
4. Use the [staging checklist](STAGING_ACCEPTANCE.md#phase-7c-ai-execution) before any external provider or model acceptance.

The provider-free FFmpeg smoke produces a real MP4 from synthetic inputs. It verifies media rendering, while OpenAI and Ollama adapter fixtures verify request shaping and result validation without sending a provider request. End-to-end AI-generated video and live provider acceptance remain open. See [agent handoffs and capability matrix](AGENT_PRODUCTION_WORKFLOWS.md).
