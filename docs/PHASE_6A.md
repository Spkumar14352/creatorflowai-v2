# Phase 6A billing and credits

At **Billing**, workspace owners and billing members can review versioned INR credit packs, payment history, verified receipts, the authoritative credit wallet and current verified credit rates. Workspace members can see only the aggregate wallet balance on the Dashboard. Usage filters group recent settled entries by project, provider, model or capability. Estimates use verified rates from the existing catalog. The generation studio still verifies the exact offer and takes the reservation under the existing policy.

The design index names Module 23, but its prototype and screenshots are absent from the Phase 6A baseline. The responsive Billing workspace uses the existing studio components and light, dark and system tokens.

## Readiness

| Capability | Status |
| --- | --- |
| Razorpay INR credit packs | Test-mode code implemented. Live Razorpay test-merchant acceptance is pending. Explicit server flags and workspace entitlement are required. |
| Razorpay live checkout | Disabled in the frontend, Edge Functions, worker and database. |
| Monthly and annual subscription catalog | Immutable catalog versions are supported. The repository supplies no commercial prices or benefit commitments. |
| Recurring activation, renewal, upgrades, downgrades, cancellation and proration | Unavailable. Merchant eligibility, commercial benefits, renewal behavior and business rules require verification. |
| Existing workspace access and generation | Kept under the existing role, provider readiness, exact offer and ledger rules. No paid subscription rules are enforced against existing projects. |
| Receipts | Verified test-payment receipt is printable and downloadable using the approved merchant profile configured for the purchase. |
| Statutory invoices and GST | Disabled pending merchant identity and tax review. The receipt is a test document. |

On **2 December 2026**, Razorpay's official SDK repository was reachable for [orders](https://github.com/razorpay/razorpay-node/blob/master/documents/order.md), [payments](https://github.com/razorpay/razorpay-node/blob/master/documents/payment.md), [refunds](https://github.com/razorpay/razorpay-node/blob/master/documents/refund.md), [webhooks](https://github.com/razorpay/razorpay-node/blob/master/documents/webhook.md), and [signature utility](https://github.com/razorpay/razorpay-node/blob/master/lib/utils/razorpay-utils.js). Direct Razorpay documentation was blocked by this workspace network. Confirm [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/), [webhook event availability](https://razorpay.com/docs/webhooks/), and [subscription eligibility](https://razorpay.com/docs/payments/subscriptions/) in the intended ProdXStore merchant account. The current code leaves recurring and live checkout off.

## Database setup

1. Run the [read-only billing preflight](../supabase/tests/billing_preflight.sql) in V2 staging. Check the existing wallet, ledger, pricing and reservation tables, workspace memberships and Phase 5D worker. The Phase 6A markers should be absent before a first installation.
2. After confirming migration history through `202612010007_phase_5_analytics_intelligence.sql`, manually apply [202612010008_phase_6_billing.sql](../supabase/migrations/202612010008_phase_6_billing.sql) once in SQL Editor. The incremental migration is transactional. If it errors, preserve the message and resolve schema drift before retrying. Keep the combined SQL out of the upgrade.
3. Rerun preflight. These verification queries are also read-only. Expected results are false, false and true.

```sql
select has_table_privilege('authenticated','public.credit_ledger','INSERT') as browser_can_grant,
       has_function_privilege('authenticated','public.cfa_billing_fulfill(uuid,text,text,int,text,text)','EXECUTE') as browser_can_fulfill,
       has_function_privilege('service_role','public.cfa_billing_claim_event()','EXECUTE') as worker_can_claim;
```

## Test-mode merchant configuration

Confirm the intended Razorpay account, V2 staging domain, test webhook endpoint and designated test workspace with the authorized ProdXStore operator. Only enable test checkout against a staging database with no production credit consumers. Supply the actual test merchant identity and business address for receipts. Protect all credentials in server environment settings.

- Set `CFA_ENABLE_BILLING=true` and `CFA_BILLING_MODE=test` on the Edge Functions and trusted billing worker.
- Set `RAZORPAY_KEY_ID` to the intended `rzp_test_…` key and `RAZORPAY_KEY_SECRET` to its corresponding secret. Keep the secret out of Git, Vite and browser settings. Checkout receives only the public test key and one authorized provider order.
- Set `RAZORPAY_WEBHOOK_SECRET` on the webhook function. Create a separate high-entropy value for the staging endpoint.
- Keep `CFA_STUDIO_ORIGINS` restricted to approved frontend origins. Use the existing Supabase Edge environment. The Node worker uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- Deploy `billing-checkout` and `razorpay-webhook` to the authorized **staging** project after approval. The first validates the Supabase bearer and current workspace billing role. The second authenticates via the raw-body HMAC and event ID.
- Configure the Razorpay **test-mode** webhook destination as `https://<staging-project>.supabase.co/functions/v1/razorpay-webhook`. Subscribe, where the merchant dashboard permits, to `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, and `payment.dispute.created`. The webhook stores a digest and validated identifiers. The worker checks authoritative records before fulfillment. Team members should use the documented test payment instruments for that merchant.
- Use SQL Editor as the authorized staging operator to configure a single `billing_test_config` row with `mode='test'` and approved merchant fields. Add the designated workspace to `billing_test_workspaces` with `enabled=true`. Use the workspace UUID, not the brand UUID. Place no live rows or secrets in either table.
- Approve and insert a staged `billing_catalog` version. A pack requires a unique product key, `kind='pack'`, `cycle='one_time'`, positive integer amount in paise, the approved included tax in paise, positive credits, currency `INR`, an effective timestamp, and `state='offered'`. The catalog is empty by default. A merchant/operator must supply actual test terms and price. The current effective revision wins. Insert a new version to revise or retire a product. Existing orders retain their exact original terms.

## Payment processing and recovery

The browser sends the selected catalog UUID and purchase UUID. The authoritative amount, currency, tax amount, credit quantity, merchant and terms come from the database. The order creation claim uses a single persisted attempt. A Razorpay callback verifies HMAC over the stored provider order ID and supplied payment ID, then reads the order and payment from Razorpay. A verified capture with the expected provider IDs, receipt, currency and paise amount inserts one purchase event and updates the internal order atomically. `authorized` and `failed` payments grant nothing. A delayed failed event never reverses a verified payment.

Run the worker on Node 24 in the configured staging environment.

```sh
node workers/billing.ts claim
node workers/billing.ts recover
node workers/billing.ts reconcile PURCHASE_UUID
```

Each claim handles one signed event. Provider event IDs and body hashes deduplicate retries. Lease recovery uses bounded retries. If a checkout created an uncertain order, reconcile the **original** internal UUID. Recovery uses the provider order list with the exact merchant receipt, accepts one matching result, and never sends another order creation request. If association or outcome remains unclear, keep the record for operator review and inspect the test merchant dashboard. Rotate revoked staging keys in both trusted processes before trying again. Requests reject redirects and use fixed provider destinations.

Processed refunds are recorded once and linked to the original verified purchase. The test adjustment prorates refunded paise against the original captured total, rounds down to six credit decimals, and inserts only the remaining compensating debit. It uses a wallet lock shared with production, and never removes reserved credits. Insufficient available credits or a disputed order remains in operator review. A payment found already refunded before the first grant is also held. The worker only reads refunds from Razorpay. It never issues a refund or changes a live subscription. Production needs an approved policy for partial refunds, disputes, consumption, rollover and credit expiration.

## Acceptance

- Run `npm ci`, `npm run check`, and `CFA_PGLITE_MODULE=<installed-module-dir> node supabase/tests/billing.integration.mjs`. The automated HTTP fixtures and disposable PostgreSQL use synthetic data.
- Confirm that an owner and a billing member can view a test offer, while a viewer and an unrelated workspace cannot access financial records or initiate payment.
- Perform a genuinely authorized test-mode payment in staging and compare the Razorpay capture, exact order amount, one credit purchase entry and receipt. Replay a signed event and verify no second grant. Check callback delay, reservation protection, partial refund, wallet isolation and operator reconciliation.
- Live activation would require separate approval of domain, merchant KYC, products, entitlements, signed webhook delivery, tax and invoicing obligations, promotion and credit policies, refunds, disputes and recurring eligibility. Live checkout is hard-disabled in this release.
- Existing Phase 2 and 3 media and duration limits, Phase 5A hosted approval acceptance, YouTube staging gates and disabled social platforms remain applicable. Estimator totals are single-rate arithmetic, with no multi-project quote or fiat conversion. Recurring billing and broader paid entitlement enforcement are pending.
