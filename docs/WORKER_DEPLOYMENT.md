# Trusted worker deployment

The Node supervisor invokes existing one-shot worker commands. Opt in with a comma-separated `CFA_WORKER_LANES`. Supported lanes are scene, assistant, byok, agents, media, render, publishing, analytics, billing and operations. The default includes zero lanes. A bounded concurrency of one is the default. Set `CFA_WORKER_CONCURRENCY` from one to four only after measuring host headroom. Override a lane interval with `CFA_WORKER_INTERVAL_<LANE>_MS`, from 5000 to 3600000 ms.

```sh
npm run workers -- config
npm run doctor
npm run workers -- start
npm run workers -- status
```

Only trusted operator hosts receive `SUPABASE_SERVICE_ROLE_KEY`. Use `config` to report missing names without exposing values. Enable paid, test billing and private publishing lanes explicitly and require each original application authorization. Local customer-owned Ollama workers use the [existing scoped runner](LOCAL_AI_WORKER_SETUP.md) separately.

Each lane uses an atomic database lease. Provider workers still apply their own exact permissions, job claims, idempotency and reconciliation. Scene polling only selects jobs with a persisted provider reference. The lease is retained after a subprocess timeout. Logs record operation result, duration and a safe correlation UUID, with child output suppressed. Exit success describes the worker invocation, including an empty queue. It does not certify hosted acceptance.

On Linux, review [the example systemd service](../deploy/creatorflow-workers.service). Install under a dedicated account with a read-only application directory and protected environment file. Set memory and CPU limits after sizing, monitor local disk, and keep FFmpeg in the service cgroup. Apply separately approved staging changes before enabling the service. For maintenance use systemctl stop and confirm the service drained. Stop dispatch before investigating uncertain provider or billing operations. Review the original job reference and use the applicable existing reconciliation command.

For the extended render profile, verify one-input and total temporary disk, host process bounds, worker lease renewal and direct private Storage limits. An operator must explicitly configure both the DB profile and `CFA_ENABLE_EXTENDED_RENDER=true` and add `landscape-1080-5m` to `CFA_RENDER_PROFILES`.

## Phase 7F

Hosted worker start/status require `CFA_RELEASE_ENV`, `CFA_EXPECTED_SUPABASE_ORIGIN` and an identical marker from `cfa_release_identity()`. Review [worker acceptance and staging settings](RELEASE_CONFIGURATION.md) before starting any worker lanes.

## Phase 8

The optional [factory lane](FACTORY_SCHEDULER.md) records planning occurrences only and requires explicit staging and workspace authorization.

## Phase 8C provider-free production

See the [Phase 8C status](PHASE_8C_COMPLETION.md) and the [staging installation and workflow](FACTORY_PRODUCTION_ORCHESTRATION.md). The existing hosted release gates apply.

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.

## Phase 9

See the [Phase 9 capability matrix](PHASE_9.md) and the [staging workflow](CAMPAIGN_WORKFLOWS.md). Hosted release gates remain in force.
