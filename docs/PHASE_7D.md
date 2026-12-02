# Phase 7D social publishing and billing

Phase 7D adds streamed YouTube upload preparation with resumable byte checkpoints, bounded YouTube analytics responses, and a gated Razorpay test subscription path with remote payment reconciliation. It preserves the existing queue, Approval Center, billing catalog, wallet and ledger.

| Area | Implemented scope | Acceptance |
| --- | --- | --- |
| YouTube publishing | Existing OAuth and exact approvals. Worker prepares the verified original in temporary storage and transmits one chunk at a time to the encrypted resumable session. | Local adapter and database fixtures tested. Hosted upload and recovery pending. |
| Larger private YouTube test uploads | Default 8 MiB. Up to 64 MiB is a code ceiling, gated by operator settings, decoded ingest metadata and a current paid test entitlement. | Hosted Storage, YouTube and worker capacity pending. Phase 7B rendering limits apply. |
| YouTube Analytics | Existing authorized channel/video measurements, API shape validation and bounded responses. | Local fixtures only. Hosted consent and live measurements pending. |
| Instagram and Facebook | Unavailable in the platform directory. | Meta app review, permissions, publishing and measurements pending. |
| Razorpay credit packs | Existing test-only checkout, wallet fulfillment, refunds and reconciliation. | Local regression coverage. |
| Razorpay subscriptions | Approved immutable plan mapping, staging authorization, current provider status, signed webhook queue and exactly-once paid-cycle grants. | Test adapter and disposable database fixtures only. Hosted merchant verification pending. |
| Live commercial billing | Disabled. | Merchant approval, live/test isolation acceptance, statutory receipts, subscription refunds/disputes and broader entitlements pending. |

## Manual migration

1. Verify the V2 staging project, Phase 7C installation, and current test merchant configuration. Run the [read-only preflight](../supabase/tests/social_commercial_preflight.sql). The three new subscription table markers should be missing before installation.
2. When approved, apply [202612020004_phase_7_social_commercial_billing.sql](../supabase/migrations/202612020004_phase_7_social_commercial_billing.sql) once. Rerun the preflight and confirm the new tables have RLS and deny direct browser reads.
3. Review the [staging checks](STAGING_ACCEPTANCE.md#phase-7d-social-and-billing) before enabling anything. Keep public publishing and live financial actions separately gated. Existing manually installed migration history must be preserved.

[YouTube setup](YOUTUBE_PUBLISHING_SETUP.md) · [Meta prerequisites](META_INTEGRATION_SETUP.md) · [Razorpay test setup](RAZORPAY_SUBSCRIPTIONS_SETUP.md) · [Commercial billing architecture](COMMERCIAL_BILLING_ARCHITECTURE.md)
