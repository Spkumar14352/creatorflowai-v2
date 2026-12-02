# Phase 5D Content Analytics

The Analytics workspace at `/analytics` shows measured performance for confirmed CreatorFlowAI publications. It includes an overview, filterable content records, per-video details, source management, an observational experiment register, evidence-based recommendations, CSV and JSON exports, and a printable report. Dashboard and Planner link to scoped performance. The existing workspace and brand selector controls visibility.

## Platform readiness

| Platform | State |
| --- | --- |
| YouTube | Code and isolated tests available. Staging is disabled by default and requires both Supabase operator configuration and an explicit worker and OAuth flag. Live consent, report combinations and policy acceptance are pending. |
| Instagram, Facebook, TikTok, LinkedIn | Unsupported. There are no enabled adapters or automatic fallbacks. |

On **2 December 2026**, the official [YouTube Analytics discovery document](https://github.com/googleapis/google-api-go-client/blob/main/youtubeanalytics/v2/youtubeanalytics-api.json), [YouTube Data API discovery document](https://github.com/googleapis/google-api-go-client/blob/main/youtube/v3/youtube-api.json) and [Google OAuth client source](https://github.com/googleapis/google-auth-library-nodejs/blob/main/src/auth/oauth2client.ts) were available for verifying paths, parameters, statistics fields and OAuth. Direct Google developer and policy documentation was blocked by the workspace network proxy. Before enabling collection, review the [channel-report combinations](https://developers.google.com/youtube/analytics/channel_reports), [metric definitions](https://developers.google.com/youtube/analytics/metrics), [OAuth incremental authorization](https://developers.google.com/identity/protocols/oauth2/web-server#incrementalAuth) and [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies) from an authorized environment. Confirm the specific combined report against a real staging channel. There is no claim of policy approval or live API acceptance.

## Supported measurements

| Measure | Provider field and source | Handling |
| --- | --- | --- |
| Views | Analytics `views` | Add observed daily reports over non-overlapping dates |
| Estimated watch time | Analytics `estimatedMinutesWatched` | Sum reported minutes |
| Average view duration | Analytics `averageViewDuration` | Weight reported seconds by views for the same publication/day and exclude missing pairs |
| Likes, comments, shares | Analytics `likes`, `comments`, `shares` | Sum observed counts. Interactions are the three reported actions combined when all are present |
| Subscribers gained and lost | Analytics `subscribersGained`, `subscribersLost` | Content-attributed counts. Net is gained minus lost when both are present |
| Latest cumulative views, likes, comments | Data API `viewCount`, `likeCount`, `commentCount` | Keep the latest validated lifetime snapshot for a video. It is displayed separately and is never added to period totals |

The daily contract uses `ids=channel==MINE`, dimension `day`, an exact `video==ID` filter and day pagination. It requires explicit `yt-analytics.readonly` consent. Data API status and video counters use the existing `youtube.readonly` permission. Monetary data, impressions, click-through rate, average percentage viewed, retention, channel-wide growth and audience demographics are unavailable. No unique audience counts are estimated. Missing observations stay unavailable, even if the user selects a 90-day range. Current Pacific day is excluded. Private staging jobs are excluded. If a formerly visible publication is found private or absent from the verified channel response, it is hidden and its stored analytics are removed. Only confirmed V2 publications are mapped, including eligible unlisted publications. The worker does not import the channel's full history.

## Database installation

1. Run [the read-only staging preflight](../supabase/tests/analytics_preflight.sql). Verify the baseline and Phase 5B and 5C markers and confirm `cfa_analytics_claim()` is absent before first installation.
2. After the target V2 database has migrations through `202612010006_phase_5_agent_orchestration.sql`, manually apply [202612010007_phase_5_analytics_intelligence.sql](../supabase/migrations/202612010007_phase_5_analytics_intelligence.sql) once in SQL Editor. The migration is transactional. Keep the original combined SQL out of the upgrade.
3. Rerun preflight and inspect these read-only privileges. Expected results in order are false, true, false and false.

```sql
select has_function_privilege('authenticated','public.cfa_analytics_claim()','EXECUTE') as browser_can_claim,
       has_function_privilege('service_role','public.cfa_analytics_claim()','EXECUTE') as worker_can_claim,
       has_table_privilege('authenticated','public.analytics_measurements','INSERT') as browser_can_write,
       has_table_privilege('authenticated','public.analytics_snapshots','SELECT') as browser_can_read_private_snapshot;
```

## Staging configuration and commands

On a staging Google Cloud project, enable both YouTube Data API v3 and YouTube Analytics API and approve the test OAuth consent details. Register the same exact HTTPS callback as Phase 5B. The existing publishing account must be connected. In Analytics → Sources, request the additional analytics grant for the same channel. The incremental consent flow still validates PKCE, one-time state, the original brand and actor, provider identity and scope. Publishing-only consent does not authorize synchronization.

Use server-side Phase 5B variables `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `CFA_GOOGLE_REDIRECT_URL` and `CFA_PUBLISHING_VAULT_KEY`. Keep the existing OAuth Edge allowlist and return origin. After staging deployment is approved, redeploy the updated `publishing-oauth` Edge Function with the usual V2 project selection. Set `CFA_ENABLE_YOUTUBE_ANALYTICS=true` on that Edge Function and the Node 24 analytics worker only after the staging policy review. Save this explicit operator configuration with staging SQL Editor authorization.

```sql
insert into public.analytics_provider_config (platform,readiness,refresh_minutes)
values ('youtube','development_testing',1440)
on conflict (platform) do update set readiness=excluded.readiness,refresh_minutes=excluded.refresh_minutes;
```

Queue a synchronization with **Refresh analytics** on the authorized account, then run time-limited commands on the trusted host.

```sh
node workers/analytics.ts claim
node workers/analytics.ts recover
node workers/analytics.ts status JOB_UUID
```

The DDL controls the minimum time between manual requests, configurable from 60 to 1440 minutes. One active job per account is enforced. State changes are recorded in an append-only, brand-scoped audit log. Each command claims one lease and handles at most three publications before yielding its cursor. Initial backfill is up to 28 completed Pacific days and a recent successful sync reduces the refresh window to seven days. Provider pagination and requests are bounded and use fixed Google hosts. Retryable quota, network and service failures back off and stop after three attempts without progress. Invalid reports can be recorded as partial, with earlier confirmed results retained. A malformed second page prevents saving that publication’s report. Use Sources or the status command to inspect safe job details and run `recover` after worker interruption. A scheduler can invoke both commands after explicit approval, but this release starts with manually queued syncs and has no autonomous enqueue schedule. Check Google’s [quota documentation](https://developers.google.com/youtube/v3/determine_quota_cost) and the configured project’s actual quotas. No paid analytics service or AI request is used.

## Reports, recommendations and agent

The report preserves source, retrieval timestamp, selected dates and coverage. A view delta appears only when both windows have complete view coverage for the same cohort. Group metrics represent observed format/campaign totals. Per-content details include the Phase 5B export and exact media version. CSV escapes spreadsheet formula prefixes and exports the current page. JSON includes current-page records and the full filtered daily chart totals. Printable monthly reporting uses a custom calendar range.

Recommendations compare the current page only and use comparable publications from the same account, format, recorded language and date window with publishing ages within 14 days. A comparative suggestion requires at least four peers with full view coverage and at least 50 views for the candidate. The follow-up threshold is 1.5× peer median views. Engagement review flags up to half the median recorded interactions per 100 views, with like/comment/share coverage and at least 50 views for each eligible peer. These are observational experiments. Coverage cards expose missing report days. Recommendation state can be saved or dismissed. Planner handoffs are unscheduled ideas, Assistant handoffs create empty reviewable conversations, and the project wizard requires manual confirmation. Experiment variants and notes are user-authored. The app never changes a live asset.

In **AI Agents**, select **Analytics performance review** and a project with measured data. Its exact approved plan references a hashed, immutable 28-day snapshot for one authorized channel and at most 20 publication records. The local workflow verifies the snapshot, validates measurements, generates observational recommendations and prepares a human-reviewable artifact. Run the existing `workers/agents.ts claim` worker with its Phase 5C settings. The new agent uses zero provider credits, calls no model, and makes no external writes. If authorization or freshness is lost, the evidence becomes unavailable and the workflow cannot publish or proceed with the old snapshot.

## Privacy and acceptance

- Analytics access is account- and brand-scoped. Only the trusted worker writes validated measurements. Tokens use the existing server-side encrypted vault, and raw API responses are never stored. Audience identities and suppressed data are unavailable.
- The local data ceiling is 30 days after provider retrieval. Expired rows and snapshots are hidden from reports and the agent, and `recover` purges them. Removing analytics access or disconnecting the account purges provider measurements, snapshots and derived agent artifacts. Analytics-only removal clears the local permission while leaving publishing authorization in place. Use Google account settings to revoke the external app grant. User-written idea and experiment drafts remain.
- For staging acceptance, verify policies and quota, confirm OAuth scope on an authorized staging channel, sync a real eligible publication, and compare daily and cumulative data by their actual periods in YouTube Studio. Check missing values, privacy changes, token expiry, deletion and a second tenant. Trigger a detached Analytics Agent workflow and verify the evidence provenance.
- Run `npm ci`, `npm run check`, and the disposable database test via `CFA_PGLITE_MODULE=<installed-module-dir> node supabase/tests/analytics.integration.mjs`. Mocked provider and browser results are separate from hosted acceptance. The Phase 2 and 3 render and media limits, Phase 5A approval boundaries, and Phase 5B YouTube staging restrictions still apply.
