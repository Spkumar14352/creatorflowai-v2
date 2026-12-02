# Phase 5C AI Agent Manager

At **AI Agents** in the signed-in brand workspace, users can browse the 40-role catalog, inspect policies, create template-based plans, authorize the exact plan and view outputs and workflow history. Managers can enable supported roles and change attempt and lease limits. Optimistic configuration revisions reject stale edits. Each new plan captures its configuration versions and limits. The enable switch applies to pending and in-flight work.

## Workflows

| Template | Local behavior |
| --- | --- |
| Production readiness review | Executes all eight tasks. Scopes the project, records the project, indexes saved research, verifies the spend boundary, prepares a brief, builds a QA checklist, summarizes dependency evidence and produces an operator handoff. |
| Export approval readiness | Executes four local tasks. Prepares render and quality handoffs, indexes saved SEO and revalidates the exact YouTube export approvals captured in the plan. |
| Short video production | Prepares evidence and briefs through storyboard planning. Stops at reviewed storyboard. |
| Long-form documentary | Indexes saved research. Stops at human fact review. |
| Thumbnail production | Records the project topic. Stops at thumbnail concept generation. |
| Social carousel | Indexes saved research. Stops at slide content. |
| Product promotion | Stops at product information verification. |
| Telugu AI educational content | Indexes saved references. Stops at human source verification. |

Templates are versioned plans with ordered dependency edges. A dependency must point to a preceding task, so a template cannot introduce cycles. Completed task references include stored hashes. An unsupported step remains blocked. Use the existing studios for manual work. This release cannot attach a manual checkpoint result to unblock an incomplete template.

## Runtime and security

The Agent Manager uses the existing project selection, appearance and access model. PostgreSQL stores immutable plans, task specifications, SHA-256-linked versioned artifacts, authorization checkpoints, and append-only events. Approval is bound to the exact plan and checked against current project and membership records at claim and completion. The Approval Center still owns studio artifacts and their approval decisions. This workflow checkpoint grants permission only to execute local briefing and validation. It cannot approve a storyboard, reserve generation credits, send an external upload or publish content.

A trusted Node process claims database tasks. It validates the work against a fixed TypeScript tool allowlist and validates bounded structured results again before saving. Objectives and source references remain data. The runtime offers no end-user tool definitions, arbitrary URLs, shell access, access to unrelated projects or repository write capability. Its database credential remains on the trusted worker host. Authenticated users have brand-scoped reads and RPCs. The worker can update trusted state only through the lease-gated agent RPCs. Actor IDs in audit history identify the initiating user or authorized operator.

The runtime claims up to two independent tasks per workflow and eight across the queue. Brand planning is limited to 30 new workflows per hour. A pause stops new claims and can let existing local tasks finish. Cancellation clears unfinished leases and preserves completed artifacts. Revocation invalidates active leases. Expired leases use bounded local retries with backoff. The worker never retries provider requests because this runtime performs no external submissions. Use the original worker's reconciliation procedure for separately authorized external jobs.

## Cost and provider availability

Every executable task has a versioned zero-provider-credit cap. Plans also record the human-approved workflow ceiling, which cannot enable paid execution. Phase 5C does not reserve or settle credits. For paid generation or a model-assisted draft, use the existing Assistant or production studio and its separate exact-offer authorization and ledger. Consumer subscriptions do not configure API access. OpenAI remains independently available through the existing Assistant when its supported model, price and credentials are configured. OpenAI, Gemini, Anthropic and Ollama have no executable orchestration adapters in this batch. No worker accepts arbitrary model names or endpoints.

Export approval readiness reuses Phase 5B eligibility at completion and stores only safe approval, export and checksum references. It does not create a publishing job.

Saved artifacts are local briefs and checks, with exact plan and upstream task references, research and SEO revision IDs, fixed prompt and definition versions, and checksums. Existing scripts, storyboard, timeline, media and creative studio versions are kept intact. Automated execution does not currently create versions in those studios or attach external job IDs. System Monitoring and Issue Triage are confined to workflow evidence. Developer and Maintenance has no execution privileges.

## Manual staging SQL

1. Run the [read-only preflight](../supabase/tests/agents_preflight.sql) in the V2 staging SQL Editor. Verify all five baseline tables and the writer, Assistant, exact-review and publishing functions. The agent claim function should be absent for a new Phase 5C installation.
2. After confirming the existing migration history through `202612010005_phase_5_social_publishing.sql`, apply [202612010006_phase_5_agent_orchestration.sql](../supabase/migrations/202612010006_phase_5_agent_orchestration.sql) once. The migration is transactional. Preserve any error and fix schema drift before retrying. Do not reapply the combined SQL file to a provisioned project.
3. Run the preflight again. Confirm the agent claim procedure exists. Use these read-only privilege checks.

```sql
select has_function_privilege('authenticated','public.cfa_agent_claim()','EXECUTE') as browser_can_claim,
       has_function_privilege('service_role','public.cfa_agent_claim()','EXECUTE') as worker_can_claim,
       has_column_privilege('authenticated','public.agent_tasks','lease','SELECT') as browser_sees_lease,
       has_table_privilege('authenticated','public.agent_events','INSERT') as browser_can_write_events;
```

Expected values in order are false, true, false and false.

## Worker and staging acceptance

Use Node 24 on a trusted host with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `CFA_ENABLE_AGENT_WORKER=true`. Keep server credentials out of browser configuration. There are no new public environment variables and no new provider secrets for this workflow.

```sh
node workers/agents.ts claim
node workers/agents.ts recover
```

Each claim processes one eligible task. Use a trusted periodic runner to invoke both commands in staging. Two workers may process independent steps under the database limits. Use the Activity and Failures tabs when checking worker behavior. If the worker cannot confirm persistence, let the lease expire and use recovery. For a manual retry, review the failure and verify a valid exact-plan checkpoint. Review changed inputs in a new workflow.

- Open a staging project, authorize its exact readiness plan, run the worker and verify eight completed artifacts and recorded hashes.
- Check a second brand and a viewer account, revoke a plan during a leased task, and confirm no subsequent worker commit.
- Run the separate Export approval readiness template with an approved YouTube MP4, then verify a revoked approval is excluded. Check the six partial templates stop at their documented checkpoint. Confirm existing media, rendering, and publishing boundaries still apply. Batch A retains its 24-clip, 90-second, 720p/24 fps render limits. The relevant media and publishing paths retain the 8 MiB cap. YouTube requires live staging acceptance and the other social platforms remain disabled. Phase 5A requires hosted acceptance.
- Run `npm ci` and `npm run check`. For disposable PostgreSQL, use `CFA_PGLITE_MODULE` pointed to an installed temporary `@electric-sql/pglite` module and run `node supabase/tests/agents.integration.mjs`. The integration fixture runs the real deterministic executor against migrations in an in-memory database. Browser fixture verification and hosted acceptance are separate.

## Agent readiness

All entries have definition and prompt version 1. **Local** means implemented and exercised in automated executor tests. **Manual** means human-assisted with no worker execution. **Configuration required** roles have a catalog entry and no orchestration adapter. No role is marked staging verified.

| Department | Agent | Readiness |
| --- | --- | --- |
| Management | Master Orchestrator Agent | Local |
| Management | Project Manager Agent | Local |
| Management | Workflow Planner Agent | Local |
| Management | Budget Controller Agent | Local |
| Research | Research Agent | Local |
| Research | Trend Discovery Agent | Configuration required |
| Research | Competitor Analysis Agent | Configuration required |
| Research | Fact Verification Agent | Manual |
| Research | Audience Research Agent | Configuration required |
| Creative | Content Strategy Agent | Local |
| Creative | Scriptwriter Agent | Local |
| Creative | Storytelling Agent | Configuration required |
| Creative | Cinematic Director Agent | Configuration required |
| Creative | Storyboard Agent | Local |
| Creative | Prompt Engineer Agent | Local |
| Production | Character Consistency Agent | Configuration required |
| Production | Image Generation Agent | Configuration required |
| Production | Video Generation Agent | Configuration required |
| Production | Voiceover Agent | Configuration required |
| Production | Music Agent | Configuration required |
| Production | Sound Effects Agent | Configuration required |
| Production | Video Editing Agent | Configuration required |
| Production | Subtitle Agent | Configuration required |
| Production | Translation Agent | Configuration required |
| Production | Rendering Agent | Local |
| Marketing | Thumbnail Agent | Configuration required |
| Marketing | Carousel Agent | Configuration required |
| Marketing | SEO Agent | Local |
| Marketing | Social Caption Agent | Configuration required |
| Marketing | Content Repurposing Agent | Configuration required |
| Quality and Compliance | Quality Assurance Agent | Local |
| Quality and Compliance | Copyright Review Agent | Manual |
| Quality and Compliance | Platform Compliance Agent | Manual |
| Publishing | Scheduling Agent | Manual |
| Publishing | Social Publishing Agent | Local |
| Publishing | Analytics Agent | Unavailable |
| Operations | Customer Support Agent | Unavailable |
| Operations | System Monitoring Agent | Local |
| Operations | Issue Triage Agent | Local |
| Operations | Developer and Maintenance Agent | Unavailable |

Phase 7C permits a current human-authorized Assistant offer to use a workflow credit ceiling and adds one exact reviewed-storyboard checkpoint. The earlier limits still apply to the deterministic agent worker itself. [Current agent workflow scope](AGENT_PRODUCTION_WORKFLOWS.md)
