# Release acceptance gates

## Proposed initial scope

The initial private beta focuses on accounts, workspace and brand setup, projects, script and storyboard, existing approved generation and narration, timeline, subtitles, verified MP4 exports, exact-version approvals, settings, admin and support. Test-only billing and private YouTube can be separate staging capabilities. Optional future providers and agent roles are outside the core release gate.

| Gate | Required evidence | Current decision |
| --- | --- | --- |
| Private beta | Hosted registration and MFA, two-tenant isolation, private media, reliable worker operations, one verified hosted topic-to-export path, support response and a recovery procedure | Blocked pending hosted acceptance |
| Public beta | Private beta evidence plus measured capacity, accessible user journeys, privacy policies, incident response and owner approval | Blocked |
| Commercial launch | Public gate plus authorized merchant, live financial isolation, approved pricing and entitlements, legal/tax review, actual backup restore, operational support and explicit owner approval | Blocked |

Track local evidence, configuration, unavailable capabilities and approved staging results individually. Keep provider and financial flags off until their exact evidence exists.

## Phase 7F

Use the [Phase 7F release gates](PHASE_7F.md) and [hosted evidence](HOSTED_ACCEPTANCE_EVIDENCE.md) for current decisions.

## Phase 8

[Phase 8](PHASE_8.md) inherits the Phase 7F gates. Verify hosted authentication, isolation, production workflow, and scheduler safety on staging before release review.

## Phase 8C provider-free production

See the [Phase 8C status](PHASE_8C_COMPLETION.md) and the [staging installation and workflow](FACTORY_PRODUCTION_ORCHESTRATION.md). The existing hosted release gates apply.

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.

## Phase 9

See the [Phase 9 capability matrix](PHASE_9.md) and the [staging workflow](CAMPAIGN_WORKFLOWS.md). Hosted release gates remain in force.
