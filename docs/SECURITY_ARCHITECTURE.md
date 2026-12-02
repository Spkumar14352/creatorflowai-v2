# Security architecture

Supabase Auth provides identity. Browser navigation is advisory. PostgreSQL RLS and RPC checks use the authenticated identity and current workspace or brand membership. Platform roles are separate from customer roles. Use the existing [manual Super Admin bootstrap](PHASE_6C.md). The administrator database boundary requires AAL2 for protected reads and a recent verified factor for sensitive writes. Credit adjustments must be approved by a separate authorized user. Workers use isolated server credentials, leased jobs, and service-only RPCs. Their claims and execution paths validate authorization and approval as close as possible to the external action.

## Database permissions

| Operation | Authority |
| --- | --- |
| Project and media metadata | Current role and exact brand scope through RLS or authorized RPC |
| Invitation list, create, rotate, revoke | Current workspace owner through restricted RPC |
| Invitation acceptance | Authenticated, verified matching recipient and expiring token, without existing membership |
| Spending policy reads and writes | Current workspace owner or billing member through restricted RPC |
| Wallet reservation and settlement | Authorized current paid request and trusted worker settlement through existing wallet RPCs |
| Provider vault | Authorized service endpoints and current settings role, masked browser status only |
| Platform security readiness | Current Security-capable platform role and AAL2 |
| Personal export and deletion review | Current personal identity and owner check for workspace deletion review |
| Audit, ledger and approvals | Scoped readers and controlled append paths, no direct browser mutations |

Phase 7A RPCs use explicit empty search paths and restricted execute grants. Private tables deny direct browser access. The local catalog inventory checks RLS-enabled public tables, browser privileges and security-definer routines. Cross-tenant tests exercise representative reads and writes. Database owners and hosted service credentials remain privileged. Restrict access to them and review audit retention separately from privacy deletion.

## Edge Function boundaries

| Function | Authentication and validation |
| --- | --- |
| media-download | Supabase `getUser`, caller-scoped version lookup, approved object namespace, 2 KiB JSON, 60-second signed link |
| media-upload | Supabase `getUser`, role and tenant checks in ingest RPC, 8 MiB file bound, content and checksum validation |
| research-sources | Supabase `getUser`, research role checks, 4 KiB JSON and fixed source destinations |
| publishing-oauth | Auth plus role for initiate, callback-bound expiring state, PKCE and cookie, 4 KiB JSON for client requests |
| billing-checkout | Supabase `getUser`, authorized workspace and immutable product version, 8 KiB JSON, Razorpay test mode |
| razorpay-webhook | Provider HMAC over bounded raw bytes, server-side payment/order exchange, currency and amount validation and event idempotency |
| provider-settings | Supabase `getUser`, current workspace role and persisted rate gate, bounded 180,000-byte JSON, fixed read-only verification destinations |

Each route owns its authentication because the gateway configuration uses `verify_jwt=false`. CORS limits browser origins where configured. Supabase Auth and dashboard controls handle account rate limits. Invitation create and rotate share a rolling workspace limit. The existing settings gate groups credential actions and avatar changes by authenticated actor at 12 actions per bucket per hour. Billing, analytics, publishing, generation and admin retain their current eligibility and idempotency controls. These controls should not be treated as universal request-rate limits.

## Media, providers and untrusted inputs

New signed links require fresh authorization. Previously issued links can still work until the 60-second expiry. Signing only accepts canonical brand/asset/version object keys. Inventory legacy records in staging and review any key needing relocation against its original checksum and references. Keep independent media and snapshot histories intact. Workers use fixed provider hosts and reject redirects on security-sensitive upstream requests. Replicate output retrieval accepts only HTTPS from its approved delivery domain and does not send the API token to that destination. Restricted demuxers, protocol allowlists and process timeouts complement isolated worker hosts. Review egress DNS, CPU, memory, storage and application logging before rollout.

Protected approval checks use exact reviewed versions and checksums. Revoking approval blocks future eligible work. Once an external provider accepts a submission, local revocation cannot guarantee recall. Treat prompt, captions, externally sourced text and tool data as untrusted. The existing deterministic agent runner uses registered tasks and bounded input/output contracts. It does not gain unrestricted shell, SQL, credential or GitHub write access.

## Secret rotation and recovery

Keep provider vault keys, OAuth token encryption and client credentials, payment credentials and worker credentials in their respective server secret stores. Use the [provider key-version rotation procedure](PHASE_6B.md), preserve the old key for recovery until historical credentials have been re-entered under the active version, then retire that old version only after checking references. Do not log invitation links, TOTP data, raw credential request bodies, OAuth tokens or payment secrets. If a secret scan flags a path, investigate privately and rotate verified leaked credentials. Handled security telemetry is scoped to role, target, outcome and safe references. Review retention with the business owner.

Vercel source configuration sets no-sniff, framing, referrer, permissions and HTTPS headers. CSP is report-only for staging compatibility checks, including Razorpay test checkout. Its Supabase suffix covers staging and production project origins. Configure an exact origin list when deployment projects are known and enforce CSP after confirming authorized flows.
