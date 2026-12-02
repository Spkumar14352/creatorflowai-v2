# OpenAI BYOK text execution

Use the existing Phase 6B Settings UI to save and verify the workspace key. The browser receives masked status and a revision. Authentication verification alone does not establish generation access, available quota or price.

1. Confirm explicit approval for a staging-only external request and approve zero CreatorFlowAI credits for this capability. Use a restricted customer API key and the provider's own spend controls. External charges are separate from platform credit caps.
2. In the trusted operator worker set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CFA_BYOK_OPENAI_MODEL`, and the exact existing `CFA_BYOK_VAULT_KEY_V<version>` values in the server secret store. Set `CFA_ENABLE_OPENAI_BYOK_EXECUTION=true` only for the approved environment. Start with one invocation at a time.
3. After checking actual model access, capabilities and language, mark only the approved `assistant_text` catalog row `byok_text_ready=true` in its capabilities. Keep platform pricing separate. Enable `openai_byok_enabled` in `ai_text_execution_policy` for the intended workspace.
4. In a project-linked Assistant conversation, select the exact OpenAI BYOK target, review the external charge disclosure and authorize the prompt. Run `node workers/byok-text.ts` on the trusted operator host. The worker records provider tokens when reported and leaves monetary charges to the provider statement.
5. Confirm stored drafts can be edited and handed off with existing revision controls. Test rotation before dispatch, wrong workspace, malformed output and claim timeout using synthetic fixtures. Rotation after the provider accepted a request cannot recall it. Use observed reference and external account evidence for reconciliation. A new attempt requires separate authorization.

Disable the workspace flag or worker environment flag to pause future dispatch. BYOK charges do not enter CreatorFlowAI's wallet. This phase supplies no additional platform fee and leaves Replicate BYOK off.
