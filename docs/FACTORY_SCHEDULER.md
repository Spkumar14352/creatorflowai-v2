# Factory scheduler

New schedules are disabled. Configure local time, IANA zone, effective dates and one or more ISO weekdays. All weekdays give daily cadence and one weekday gives weekly cadence. Custom intervals, one-off manual runs, and an automatic planning job handoff remain pending.

A staging operator must authorize each workspace before a brand manager can enable a schedule. Keep the permission row absent during ordinary setup. After separate staging approval, record the workspace enablement using SQL Editor in the intended environment, substituting the approved workspace UUID:

```sql
insert into public.factory_schedule_policy(workspace_id,enabled)
values ('REPLACE_WITH_APPROVED_WORKSPACE_UUID',true)
on conflict(workspace_id) do update set enabled=excluded.enabled;
```

A manager can enable or pause an approved schedule in the UI. In a protected worker environment set the Phase 7F staging identity variables, `CFA_WORKER_LANES=factory` and `CFA_ENABLE_FACTORY_SCHEDULER=true`. Use `npm run workers -- config`, then `npm run doctor`, then `npm run workers -- start` on the tested revision. The factory child also independently verifies its staging identity.

The worker records at most 100 due planning occurrences per scan. It checks current brand and workspace roles, account confirmation and ban state, and beta eligibility. It locks candidates and deduplicates by schedule and local date. The PostgreSQL timezone database resolves UTC instants. A repeated local clock time resolves to the standard-time instant, and a nonexistent spring-forward local time moves forward by the offset change. The scheduler considers only the current local day and a 15-minute lookback window. It skips older occurrences, including missed runs outside that window.

Disable the worker flag or revoke workspace policy to stop processing. The existing supervisor controls leases and status. An occurrence stores the series revision and schedule identity with its time. If a collection is configured, it can also propose one unused editor-verified source from that collection. The proposal cites the source revision and requires ordinary manager approval. It creates no paid request, wallet reservation, production job, publication or automatic episode.

## Phase 8D.2

See the [scheduled production capability matrix](PHASE_8D2_COMPLETION.md) and [staging workflow](SCHEDULED_PRODUCTION_WORKFLOWS.md). Hosted acceptance remains a separate gate.
