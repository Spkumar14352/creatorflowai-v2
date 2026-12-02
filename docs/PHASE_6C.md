# Phase 6C Platform Administration

Open `/admin` after signing in with an assigned platform identity. The admin shell uses the existing studio design tokens. A dedicated Module 25 prototype and screenshots are absent from the Phase 6B baseline. The separate customer `/support` workspace uses existing tenant membership.

## Permission matrix

| Platform role | Allowed modules |
| --- | --- |
| Super Admin | All Phase 6C modules. Platform configuration and support intake flag. |
| Operations | Workspace summaries, providers and models, production, publishing, analytics, worker observations, storage, agent review drafts, alerts and incidents. |
| Finance | Workspace summaries, test billing, credit requests and approvals, immutable billing catalog revisions. |
| Support | Customer and workspace summaries, audited ticket threads, account requests and privacy review. |
| Moderator | Publishing operations metadata. No private media or publishing action. |
| Auditor | Authorized administrative audit and recorded operator requests. Read only. |

Workspace roles and user metadata do not grant platform access. All administrative reads require an active operator assignment and an Auth JWT at AAL2. Writes additionally require a trusted MFA method in the JWT within 15 minutes. The admin screen can challenge an already-enrolled TOTP factor through Supabase. Enrollment and hosted MFA acceptance remain separate. Sessions without an appropriate factor or trustworthy authentication timestamp cannot perform writes. Out-of-date screens cannot bypass the RPC checks.

## Admin module readiness

| Area | Local implementation |
| --- | --- |
| Overview, customers and workspaces | Scoped counts and paginated summaries from actual tables. Recent registrations are bounded by the reporting period. Current balances and queues are point-in-time records. Account restriction and restoration require manual review. Workspace investigations record a purpose. |
| Finance | Test orders, refund amounts, reconciliation requests, immutable pack and plan catalog revisions, and wallet available and reserved totals. Every credit adjustment requires a second authorized approver. |
| Providers and models | Existing catalog and pricing records, verified timestamps, rate proposals and one-way pause for new model offers. Operator review is required to activate new rates or re-enable execution. No credential values are selected. |
| Production, publishing, analytics | Safe job summaries, generation attempt metadata, exact publishing approval references and bounded analytics sync status. Private media, analytics measurements, approval bypass and automatic paid retries are unavailable. |
| Workers, storage and incidents | Authenticated heartbeat observations, recorded verified asset bytes, deduplicated operational alerts, and human-managed incident lifecycle. Orphan cleanup and measured CPU, memory or fleet uptime are unavailable. |
| Support and privacy | Customer-owned tickets, audited staff access, private notes, responses, workflow status and priority. Privacy requests move to reviewing or closed with a recorded purpose. No automated export, account suspension or destructive deletion. |
| Flags and audit | Global support-intake flag, bounded queue threshold, optional support contact and append-only app audit. Existing intake remains readable and replyable when new tickets are paused. Other flag scopes and actions are unavailable. |
| Security | Read-only assignment directory. Provisioning and revocation require the authorized SQL operator. No impersonation or browser-granted assignment. |

Admin views whitelist record fields and keep private payloads and account credentials out of projections. Customer and support summaries omit emails, password material, provider secrets and creative content. Audit fields store safe old and new states, actor, role, purpose, identifier and timestamp. Database owners can alter data and grants; the audit log is append-only for application roles.

## Financial operations

Finance or Super Admin can submit an exact adjustment against an existing workspace wallet with an idempotency ID and reason. A different authorized finance operator with recent MFA must approve it. Approval locks the requested adjustment and the same credit account row used by production before checking available units. It inserts an `adjust` ledger entry with zero reserved delta in the same transaction as approval. A debit that would make available credits negative is rejected. Original transactions remain immutable. Use the catalog editor to publish a new revision or retire the latest one. Never change the terms on an existing order.

Requests for payment reconciliation and job investigation are audited handoffs. An operator reviews the original record in the existing trusted queue and uses documented, authorized commands such as `node workers/billing.ts reconcile PURCHASE_UUID`. An admin request grants no value, starts no charge or refund, cannot mark an order captured, and never blindly submits a paid job. Test captures remain distinct from revenue. MRR, ARR, active-user estimates and recurring subscription processing remain unavailable.

## Worker and alert setup

Register each approved worker from SQL Editor after confirming its identity. Choose independent random tokens, for example with `openssl rand -hex 32`. Store only its SHA-256 hash in the database, never the plaintext secret. Keep tokens and service credentials in the trusted host secret store. Rotate by replacing the hash and the host secret together, and revoke a worker by setting its registry row to disabled.

```sql
-- Replace placeholders with approved values before running against staging.
insert into public.platform_worker_registry(name,category,token_hash,continuous,stale_minutes)
values ('<approved worker label>','operations','<sha256 hex of secret>',false,15)
returning id;
```

Configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CFA_ENABLE_OPERATIONS=true`, `CFA_OPERATIONS_WORKER_ID`, and `CFA_OPERATIONS_WORKER_TOKEN` on the trusted Node 24 host. The registry is empty by default. Existing workers keep their original commands. Register and instrument each host explicitly to obtain observations.

```sh
node workers/operations.ts heartbeat
node workers/operations.ts heartbeat success
node workers/operations.ts heartbeat failure
node workers/operations.ts scan
```

Use a separate `operations` worker identity for scans. They detect configured backlog, five recent production failures, stale continuous workers and recorded billing, publishing and analytics exceptions. A source has one durable alert. Scans update the last observation, with no duplicate alert or automatic reopening of a resolved row. Scheduled workers are not classified as offline merely for inactivity. Initial registrations without evidence show unknown. Operators acknowledge alerts, create incidents, and explicitly resolve incidents with root cause and prevention. Alerts stay in admin scope and are never sent to creator inboxes.

## Support and operational agents

Ticket creation requires active workspace membership and an optional project reference that belongs to an accessible brand. A customer can read and reply to their own tickets only. Authorized support operators supply an audit purpose to open message threads. Staff replies and notes use revision checks and recent MFA. Internal notes stay private. Customer replies insert a deduplicated event in the existing in-app notification system. The app performs no external support delivery.

The **System Monitoring**, **Issue Triage**, **Budget Controller**, **Customer Support**, and **Developer and Maintenance** registry entries have bounded deterministic review drafts in the admin area where the actor holds the relevant data permission. They summarize typed counts and recorded status across up to 25 visible rows. They do not read private tickets in bulk, invoke language models or execute actions. Their admin drafts are browser summaries of already-authorized SQL projections and are not scheduled Phase 5C jobs. Customer-level orchestration receives no platform access. Human operators write and send customer replies.

## Manual database setup and bootstrap

1. Run the [read-only preflight](../supabase/tests/admin_preflight.sql) against V2 staging. Confirm Phase 6B, billing and the existing credit ledger. Combined-schema deployments can already have proposed admin, support and flags tables. The migration extends those records and also supports the incremental-only baseline.
2. Manually apply [202612010010_phase_6_admin_operations.sql](../supabase/migrations/202612010010_phase_6_admin_operations.sql) once, after Phase 6B. It is transactional. Keep the original combined SQL out of the upgrade. Existing starter administrator assignments remain inactive pending operator review.
3. Rerun the preflight and verify that the browser cannot directly write assignments, read internal notes, or fetch credential records. The last query should return true for the trusted worker role and false for the browser.

```sql
select has_table_privilege('authenticated','public.platform_admins','INSERT') as browser_can_assign,
       has_table_privilege('authenticated','public.support_messages','SELECT') as browser_can_read_notes_directly,
       has_table_privilege('authenticated','public.ai_credentials','SELECT') as browser_can_read_vault,
       has_function_privilege('service_role','public.cfa_platform_heartbeat(uuid,text,text,text)','EXECUTE') as worker_can_report,
       has_function_privilege('authenticated','public.cfa_platform_heartbeat(uuid,text,text,text)','EXECUTE') as browser_can_report;
```

4. Through an authorized identity administration procedure, verify the named operator's actual Supabase Auth user UUID, confirmed email and separately enrolled TOTP factor. Review the change with the authorized database operator. Do not create shared credentials.

```sql
-- Replace these placeholders with the verified UUID and real review reference.
insert into public.platform_admins(user_id,role,active,reason)
values ('<confirmed-auth-user-uuid>','super_admin',true,'<approved operator change reference>')
on conflict(user_id,role) do update set active=true,reason=excluded.reason;
```

Use updates setting `active=false` and recording a reason to revoke roles. The last active Super Admin is protected. Use `billing` for Finance and `super_admin` for Super Admin in SQL. Keep at most one active assignment per operator. Browser roles cannot alter assignments. Legacy technical and release rows supply no access.

## Verification and recovery

Run `npm ci`, `npm run check`, and `CFA_PGLITE_MODULE=<installed-module-dir> node supabase/tests/admin.integration.mjs`. Local JWT assurance fixtures and browser HTTP fixtures exercise boundaries but do not verify Supabase production identity. Hosted acceptance requires a verified operator, real TOTP AAL2 session, a different finance approver, a workspace owner without admin rights, a worker registration and support visibility checks across tenants. Use staging-only synthetic balances for financial acceptance. Verify that toggling support intake has no effect on live billing or paid execution availability.

If a trusted mutation fails, check the role, factor age and target revision. Refresh current data before retrying. If a worker report is rejected, confirm its ID, hash, purpose and server-side environment. For already queued financial or provider work, preserve history and follow the original phase's reconciliation guide. Support intake can be paused without deleting history.

Live Razorpay, recurring subscriptions, statutory invoices, BYOK and local execution, non-YouTube social integrations, unverified YouTube staging, full MFA enrollment, team invitations, automatic privacy export/deletion, hard spending caps and later autonomous workflows remain unavailable. Previous rendering and media size limits still apply.
