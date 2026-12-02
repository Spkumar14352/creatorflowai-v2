# Release rollback

1. Pause new admissions and publishing/checkout acceptance. Apply the existing staging access protection while keeping self-service registration off. Record the incident owner, affected commit, environment, impacted accounts and open queue/payment records. Keep secrets out of the ticket.
2. Disable affected provider or worker flags and stop relevant worker processes gracefully. Inspect outstanding leases, pending exports, credit reservations and provider responses before retry or reconciliation. Preserve exact artifact and billing references.
3. Prefer revoking affected beta allowlist rows to closing individual access. For an authorization incident tighten the staging ingress first. Changing `release_controls.mode` to `disabled` turns off the additional beta gate and restores the established tenant authorization behavior, so use it only behind approved staging protection.
4. If the hook caused a regression, restore the previous reviewed setting or remove the Phase 7F hook from the exact role/database scope used when installing it. For the role-wide example with no prior hook:

```sql
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
```

5. Restore the prior approved frontend/Edge/worker revision together. Leave additive tables in place and review migration rollback separately. The Phase 7E worker supervisor does not validate the Phase 7F identity marker, so verify its project and dedicated credentials explicitly before resuming. Validate ingress enforcement, role isolation, private Storage delivery and review flow after rollback.
6. If database recovery is necessary, restore the verified encrypted backup into an isolated target, validate integrity and permissions, and obtain owner approval before cutover. Reconcile jobs, reservations and payments with the authoritative provider and ledger.
7. Verify the incident is closed with the operator and update the evidence register. Resume acceptance and reopen admission only with owner approval.
