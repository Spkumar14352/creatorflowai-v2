# Optional Ollama worker setup

Install Node 24 if needed. Obtain owner approval before installing Ollama, obtaining a model, or allocating substantial disk. On Windows use the official installer when approved, check `ollama list`, and record the exact installed text model name. Check RAM and disk on the actual machine with the intended context. The supplied worker uses a 4096-token context and 1024 requested output tokens with bounded timeouts. GPU acceleration is optional and unverified.

1. After the approved migration, the operator enables `local_enabled` for the V2 staging workspace in `ai_text_execution_policy`. Deploy `local-ai-worker` with `CFA_ENABLE_LOCAL_AI_WORKERS=true` and the standard Supabase Edge secrets. Keep the service role key on trusted infrastructure.
2. As workspace owner, open Settings → Local AI. Register a worker with the actual installed name. Copy the one-time scoped token to a private secret store. Tokens expire after 30 days and are revocable. Never capture screenshots containing the token.
3. Keep Ollama bound to loopback. Configure the worker in PowerShell. Load the token from your private store into `CFA_LOCAL_WORKER_TOKEN` before running the command.

```powershell
$env:CFA_LOCAL_WORKER_SUPABASE_URL = "https://STAGING_PROJECT_REF.supabase.co"
$env:CFA_OLLAMA_MODEL = "EXACT_INSTALLED_MODEL"
$env:CFA_OLLAMA_URL = "http://127.0.0.1:11434"
node workers/local-ai.ts
```

4. Refresh Settings to confirm a recorded heartbeat, then select that worker in an authorized project Assistant conversation. A worker without a recent heartbeat cannot accept newly queued work. Schedule the one-shot command sequentially. To stop, disable the scheduler or revoke the worker. Use the recorded job stage to distinguish a queued draft from one that was dispatched.
5. FFmpeg remains separate. Follow [Phase 7B Windows worker setup](RENDERING_WORKER_SETUP.md) to render an authorized saved timeline with verified or manually uploaded media. Local narration, model-assisted timed transcription and ComfyUI image generation remain unavailable. No model or local AI software was installed for this implementation.

The local worker only initiates outbound HTTPS to the V2 project and HTTP to its own Ollama loopback endpoint. There is no inbound public local AI port. Electricity, storage and compute remain operator costs.
