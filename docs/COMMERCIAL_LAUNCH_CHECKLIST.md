# Commercial launch gate

**Blocked.** Obtain owner sign-off at each gate in [PHASE_7F.md](PHASE_7F.md). Record signed-off evidence in the staging ticket before any broader registration, test processing, or commercial activation.

- Verify physical staging/production separation, test merchant credentials, test-only signed webhooks and checkout flags. Run owner-authorized sandbox tests for exact amounts, currency, approved normalized pricing, entitlement grant/revoke, duplicate processing, and financial concurrency and reconciliation.
- Approve a merchant, tax and invoicing approach, pricing, subscription terms, entitlements, refund and dispute procedures, and customer-facing legal/privacy text. Obtain jurisdiction-specific legal and financial review.
- Require a completed private and public beta review, observed capacity under demand, tenant isolation, retention/deletion policy, dispute and support ownership, monitored worker and billing alerts, and a recorded hosted backup and restore exercise.
- Define response ownership for data exposure, missed reconciliation, significant service loss and unauthorized charges. Practice [rollback](RELEASE_ROLLBACK.md) and log timestamps, decisions and reserved-credit or payment reconciliation.
- Require explicit approval for each commercial change. The existing Razorpay paths are test-only. Public publishing, live checkout, 4K and ten-minute rendering, autonomous production and legacy migration are outside the initial release scope.
