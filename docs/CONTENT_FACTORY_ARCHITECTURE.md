# Content Factory architecture

The Content Factory is a tabbed workspace for one brand in the existing Studio. Supabase RLS scopes all customer reads to brand membership and the Phase 7F beta policy. Security-definer functions perform validated mutations and enforce creator or manager scope. Database foreign keys keep project, source, series, topic and occurrence links inside the same brand. The workspace comes from the selected brand and is never accepted as a second, user supplied scope.

An editor adds a topic manually or pins an exact Vault revision. The current topic view lists potential matches by normalized titles and normalized source identities, including references to the same GitHub repository. A manager approves or rejects the topic once. The system retains the editor, time and decision. Related proposals may still be approved as follow-ups. Ranking by historical performance, keyword similarity and separate previously-published matching remain pending.

Episode creation locks the approved topic and returns the existing episode when retried. It creates a project through `cfa_write_project`, which preserves existing project authorization, tenant isolation and project quotas. The episode pins the series revision and derives the target from the chosen short or long format. When the topic has Vault evidence, the episode creates a project Research Studio revision using the exact pinned citation. A user can prepare an idempotent zero-credit workflow draft through the existing Agent Manager backend. The existing storyboard and export tables supply the observed pipeline statuses. Detailed individual artifact links and exact-version approvals continue to live in the existing production services.

The dashboard counts its loaded brand records. It is not a capacity or financial ledger. Existing wallets, reservations, spending controls, provider gates and exact approvals remain the authoritative routes to authorized work.

## Phase 8C provider-free production

See the [Phase 8C status](PHASE_8C_COMPLETION.md) and the [staging installation and workflow](FACTORY_PRODUCTION_ORCHESTRATION.md). The existing hosted release gates apply.

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.
