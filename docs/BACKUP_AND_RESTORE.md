# Backup and restore

Before staging verification, record the actual Supabase plan, backup retention, export permissions, available point-in-time recovery and access controls. The selected hosted plan and its backup features have not been verified.

Back up PostgreSQL, migration history, independently protected private Storage objects and a checksum manifest. Back up worker and deployment configuration references, audit and financial retention metadata, and independently protected vault recovery keys. Encrypt sensitive backups and separate recovery permissions. Keep plaintext worker keys and provider tokens out of backup artifacts.

The disposable drill in `npm run test:postgres` uses PostgreSQL 17, `pg_dump -Fc` and `pg_restore` into a new database. It restores a synthetic private WAV as bytes, verifies its SHA-256 against the recovered asset record, decrypts a synthetic vault fixture with a separately held test key, compares the credit wallet and verifies cross-tenant access denial. Restore timings are local measurements on small fixtures. Managed Auth, hosted object restores, vault recovery operations and off-site redundancy are separate gates.

Proposed private-beta targets for owner review are an RPO of 24 hours and RTO of four hours. Measure a real staging drill with realistic data, record steps and elapsed time, then confirm these targets. For a live incident, isolate workers before replay, preserve wallet and ambiguous provider states, and resume only after reviewing the restored state. Never restore over a live database to test recovery.
