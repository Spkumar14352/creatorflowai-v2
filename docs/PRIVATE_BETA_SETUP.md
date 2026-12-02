# Configure the controlled private beta

1. Identify the dedicated V2 staging Supabase project in the dashboard. Record its project ref and selected Vercel staging origin. Verify backups and run [production_preflight.sql](../supabase/tests/production_preflight.sql) and [readiness_preflight.sql](../supabase/tests/readiness_preflight.sql) in that project's SQL Editor. Phase 7F markers are expected to be missing before installation. Resolve any earlier missing or incorrect result against the exact migration inventory and release history before proceeding.
2. Apply [202612020006_phase_7_release_controls.sql](../supabase/migrations/202612020006_phase_7_release_controls.sql) once in staging. For a fresh project use the ordered incremental track in [DATABASE.md](DATABASE.md). Existing installations require only reviewed, missing increments. Avoid replaying the combined schema.
3. In staging SQL Editor record the exact project reference while the beta check is inactive. Replace the example reference below. Keep the workspace limit NULL until the owner approves an enforced value.

```sql
insert into public.release_controls(singleton,environment,project_ref,mode,max_projects_per_workspace)
values (true,'staging','REPLACE_WITH_20_CHARACTER_PROJECT_REF','disabled',null);
```

4. Deploy the tested staging frontend, worker build and affected Edge Functions from the same commit after the migration. Configure the staging frontend and Edge origins using [RELEASE_CONFIGURATION.md](RELEASE_CONFIGURATION.md). Leave optional flags disabled during the provider-free workflow.
5. In Supabase Auth disable self-service account creation, enable email verification, and use administrator-issued invitations for the approved testers. Configure exact staging redirect URLs and verify delivery using a staging mailbox. Record and preserve the approved staging operators. Existing workspace invitations and the beta allowlist serve separate purposes.
6. Run [release_preflight.sql](../supabase/tests/release_preflight.sql). If the PostgREST pre-request setting already exists, preserve it and review a wrapper calling both hooks in the required order. If no hook exists, the authorized operator installs the following and verifies the setting with the preflight query. The SQL migration alone does not install the PostgREST hook.

```sql
alter role authenticator set pgrst.db_pre_request = 'public.cfa_release_pre_request';
notify pgrst, 'reload config';
```

7. Record each approved tester's exact Auth UUID and owner-approved expiration in SQL Editor. Set any approved project cap before admission. The cap counts active projects across the workspace, including archived projects being restored. Continue to use the existing workspace spend caps, upload ceilings, worker concurrency and verified render profiles for other limits.

```sql
insert into public.release_beta_testers(user_id,expires_at)
values ('REPLACE_WITH_APPROVED_AUTH_USER_UUID','REPLACE_WITH_APPROVED_EXPIRATION_WITH_TIME_ZONE');

-- Only after owner approval of the tester cohort and staging access policy.
update public.release_controls set mode='private_beta'
where singleton and environment='staging';

-- To revoke an individual tester:
update public.release_beta_testers set revoked_at=now()
where user_id='REPLACE_WITH_APPROVED_AUTH_USER_UUID';
```

8. With the approved test cohort, check confirmed/eligible, unapproved, unverified, expired and revoked sessions against REST and user-facing Edge routes. Run the cross-workspace matrix and record actual HTTP results. Validate the stored-session revocation case using the same access token immediately after revocation. In-flight work needs operational review, and previously issued signed Storage URLs retain their original lifetime. Restrict issuance and verify expiry. Supabase Auth sign-in remains a distinct control surface from application authorization.
9. Confirm that an active security operator with MFA can review release configuration in Admin. Testers must retain their ordinary workspace roles. A tester row never grants a workspace or admin role. Approved platform operators who need customer-facing Edge features should be separately allowlisted and granted only the appropriate tenant role.
10. Perform the acceptance steps and record handoff evidence. For successful preflight, the release tables show RLS enabled and browser reads denied. An existing staging identity and matching frontend are prerequisites for `npm run test:hosted`.

Keep production and legacy settings isolated from this procedure. A missing or disabled beta policy preserves normal application authorization rules, so staging's Auth registration setting and approved private access protection remain essential.
