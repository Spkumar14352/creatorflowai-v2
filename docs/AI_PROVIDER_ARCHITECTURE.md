# AI provider execution architecture

The existing generation queue persists the execution mode. New text jobs reuse Assistant conversations, requests, generation events and versioned production plans. The shared structured text contract provides a strict draft envelope, bounded responses and nullable usage counters. The existing OpenAI Responses adapter and the Ollama worker implement that contract. The existing Replicate integration retains its asynchronous scene, image and narration workflow and provider-host validation. No requester can silently switch modes, models or provider accounts.

## Boundaries

- Platform-managed requests require the original verified model, current price, precise authorization and wallet reservation. The Phase 7A limits continue to apply. Assistant workflow attribution adds an optional per-workflow cap for paid script and scene offers without a second ledger.
- OpenAI BYOK uses a workspace provider credential revision. Its gated operator worker claims a single job, decrypts the exact credential with the existing vault's workspace, provider, revision and key-version binding, and then rechecks authorization immediately before a fixed Responses API call. The worker records an observed provider reference before attempting to persist the draft.
- Local workers receive jobs through a narrow outbound HTTPS endpoint, using revocable expiring workspace tokens. They receive the authorized prompt and scope-free job lease without a service key or vault material. Only models reported by the locally configured Ollama server can be used by the supplied worker. The local adapter uses loopback and rejects redirects.
- Text output becomes an editable draft only after schema validation in the worker and database. Outputs and research text are untrusted. Worker adapters expose zero tool calls. No new mode may grant claims about factual accuracy or successful publishing.
- Timeouts after possible BYOK submission require reconciliation. An expired BYOK lease is detected on an eligible worker poll and never authorizes blind resubmission. A queued request tied to a stale credential can be cancelled and separately reauthorized. A revoked local worker cannot finalize an old lease. The operator must inspect abandoned work tied to permanently revoked workers.

## API references

The implementation uses the Responses API structured JSON envelope inherited from the existing adapter, and Ollama's `/api/tags` and `/api/chat` endpoints. Documentation requests were blocked in this environment during Phase 7C and live contract acceptance was not performed. Review the official documentation and confirm the specific model supports the expected features during staging. [OpenAI Responses](https://platform.openai.com/docs/api-reference/responses/create) · [Ollama chat](https://docs.ollama.com/api/chat) · [Ollama inventory](https://docs.ollama.com/api/tags)

Phase 7E supervises existing operator worker commands using DB-backed lane leases. Provider acceptance and external usage require separate authorization. [Worker deployment](WORKER_DEPLOYMENT.md)
