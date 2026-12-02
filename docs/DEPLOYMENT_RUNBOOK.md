# Staging deployment runbook

1. Record the approved PR, tested commit and build. Use a physically separate V2 staging project before any test financial activity. Confirm the project reference and Phase 7D prerequisite with read-only preflight.
2. Apply only the reviewed pending migration in the intended Supabase SQL Editor. Verify migration markers and API grants. Check private Storage, Auth redirects, secure email, MFA and verified test tenants.
3. Configure Vercel with only public Supabase URL and publishable key. Store Edge service credentials, authorized origins, OAuth configuration, vault and test merchant secrets in the staging functions environment. Keep trusted worker credentials on the operator host. Customer-operated workers use only scoped tokens and local model configuration.
4. Verify existing Edge Functions against the staged schema and approved origins. Run browser, security and Storage acceptance. Deploy workers separately from Vercel using the [worker runbook](WORKER_DEPLOYMENT.md).
5. Enable one approved lane and collect status, resource and recovery observations. For extended rendering, perform a staged five-minute check with the actual private bucket, host budget and output registration before enabling access. Use authorized synthetic traffic first.
6. Record [release evidence](RELEASE_ACCEPTANCE.md) before requesting a rollout. A preview deployment is not release acceptance.
7. For rollback, disable affected lanes and profiles, retain original leases and financial history, then revert to the previously approved frontend and worker build. Review additive SQL before necessary forward recovery. Avoid automatic history repair and destructive data changes.

## Phase 7F

Record matching staging identities using [release configuration](RELEASE_CONFIGURATION.md) before starting hosted workers. Follow the [release rollback](RELEASE_ROLLBACK.md) procedure for incident containment.
