# Campaign workflow and staging setup

A campaign can prepare one existing Agent Manager workflow draft attached to its exact plan, with zero provider credits authorized. Users retain the existing Agent Manager, publishing and financial approvals. No independent agent or publishing engine is added.

1. Run [production preflight](../supabase/tests/production_preflight.sql), [the prior Factory preflight](../supabase/tests/factory_automation_preflight.sql), and [Phase 9 preflight](../supabase/tests/repurposing_promotion_preflight.sql) in the dedicated V2 staging project. Missing Phase 9 objects are expected before installation.
2. Confirm Phase 8D.2 and apply [202612030004_phase_9_repurposing_dubbing_promotion.sql](../supabase/migrations/202612030004_phase_9_repurposing_dubbing_promotion.sql) manually once. Repeat the read-only preflight.
3. Deploy matching app and render-worker commits. Use the existing staging workspace approval, Supabase identity and private bucket configuration. Configure the existing render lane with approved standard profiles and the required Noto font environment variables. Run `npm run doctor` and `npm run workers -- config` before launching the existing supervisor.
4. Run one authorized provider-free scenario through exact plan and final export review. Keep provider charges, e-commerce connectors and publishing disabled pending separate acceptance.

The current hosted worker, private Storage, signed downloads and external integrations require an authorized staging connection.
