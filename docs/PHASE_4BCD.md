# Phase 4 Assistant, Planner, and integration

## Read-only V2 staging preflight

The original combined SQL defines conversations, conversation messages, production plans, campaigns and planner items. It does not include the application migrations below. In the dedicated V2 staging SQL Editor, run these read-only queries first.

```sql
select name, to_regclass('public.' || name) is not null as installed
from unnest(array[
  'conversations','conversation_messages','production_plans','campaigns','planner_items',
  'research_briefs','research_sources','seo_packages','production_reservations',
  'assistant_requests','assistant_handoffs'
]) tables(name);

select signature, to_regprocedure(signature) is not null as installed
from unnest(array[
  'public.cfa_save_research(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)',
  'public.cfa_reserve_generation(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text,uuid,numeric,uuid,uuid,text,uuid)',
  'public.cfa_write_planner(uuid,uuid,text,text,text,uuid,uuid,text,text,timestamptz,timestamptz,text,text,integer)',
  'public.cfa_submit_assistant(uuid,uuid,uuid,text,text,text,uuid,uuid,numeric)'
]) procedures(signature);
```

The research function is the Phase 4A marker. The reserve function is the shared Batch B queue marker. For missing or partial earlier schema, inspect the [Batch B preflight](BATCH_B.md) and the [Phase 4A preflight](PHASE_4A.md). After prerequisites are confirmed, review and manually apply only missing incremental files in this order:

1. [202612010002_phase_4_planner.sql](../supabase/migrations/202612010002_phase_4_planner.sql)
2. [202612010003_phase_4_assistant.sql](../supabase/migrations/202612010003_phase_4_assistant.sql)

Skip the original combined or standalone phase files when their relations already exist. No application path or CI job applies the SQL. The cloud workspace could not reach the Supabase hostname, so its live installation state is unknown.

## Assistant setup and constraints

The app uses existing browser Supabase configuration. Brand conversations can store notes and manual drafts. A paid request requires an active linked project, a verified offer, a funded workspace, and explicit approval from a brand manager with workspace billing authority. Conversations, messages, Assistant jobs, handoffs and plan versions are owner-scoped. Approved destination drafts are visible to the destination's normal brand roles.

Configure the trusted Node worker with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, and `OPENAI_ASSISTANT_MODEL`. The model must be a configuration verified to support structured Responses API outputs. In the existing provider catalog configure provider `openai`, capability `assistant_text`, that exact model key, a verified `credit_per_assistant_request` rate, and supported language codes such as `["en","te","hi"]` in the model's capabilities. Set `worker_ready: true` only after validating these values and the worker's network access. Keep all secret keys on the worker host.

```sh
node workers/assistant.ts claim
node workers/assistant.ts reconcile JOB_UUID VERIFIED_CREDITS
```

Schedule claims on a trusted worker host, or run them manually in staging. The worker uses the existing credit reservation and settlement lifecycle. OpenAI receives the explicitly submitted text, bounded conversation history captured at authorization and optional selected research as data. Tools and response storage are disabled. Verify the current provider policy separately for any retention outside the response store. If a provider request is ambiguous, retain the reservation for operator reconciliation. No automatic resubmit occurs. A valid completed draft settles its approved fixed customer credit price. No provider quote or generation availability is fabricated.

## Reviewable handoffs and planning

Save or select an exact Assistant draft, select a destination, and confirm creating a new destination draft. The database records an idempotent source-version and destination-version reference. Video, Documentary and Storyboard targets create unreviewed blueprint revisions. A creator must review the intended version before production. Image, Thumbnail, Carousel and Voiceover targets create creative revisions. Project SEO creates a new SEO package and research revision. Planner creates an unscheduled idea. Existing reviewed content and exports are preserved. The default scene duration is a draft placeholder for human editing.

Planner offers month, week, list and inbox views for the active brand, campaign creation/archive, filters, deadlines, duplication, drag-and-drop, and a date-time editor for keyboard rescheduling. Times are stored as instants plus an IANA zone. Drag-and-drop preserves wall time in the displayed calendar zone. The form rejects nonexistent DST times and uses the earlier offset for an ambiguous time. Weekly recurrence creates up to 12 separate entries at the chosen local time. The database prevents writing a published state from the planning workflow. Planner opens up to the most recent 300 items.

## Acceptance checks

- Use separate V2 staging users to verify conversation privacy, isolated research and calendar reads, prohibited edits, and billing-role enforcement. Test a paid request with a real verified quote, valid language and configured worker. Check provider output, reservation and settlement against the job.
- Attach saved research, select AI Video or Documentary, and confirm the exact handed-off draft opens without replacing an existing reviewed storyboard. Exercise the remaining creative, SEO and planner destinations.
- Verify local-time scheduling, weekly recurrence over DST, keyboard and drag rescheduling, campaign management, and read-only handling for existing published records.
- Recheck Phase 1 project persistence and Phase 2/3 reviewed-scene production, private asset access and rendered exports separately with live staging services. Local tests cannot establish hosted Supabase permissions or provider behavior.

Assistant content requires human review. Only drafting is available. Provider estimates are fixed approved credit quotes. Advanced research metrics, provider-specific media controls, and previously documented Phase 2/3 limits remain pending. Publishing and autonomous actions are outside Phase 4.
