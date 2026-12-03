# Factory content intelligence

Content intelligence joins episode, production attempt, exact export, and confirmed YouTube publication. Eligible publications must have the existing authorized analytics scope and must remain visible under existing privacy controls. The method compares views for the same publication in two consecutive seven-day Pacific reporting windows. It requires fourteen distinct, recent daily observations from a real sync record. Missing values do not become zero. The UI displays observed views and measurement count without ranking future content or predicting performance.

An editor can propose a follow-up experiment. The proposal keeps opaque evidence identifiers and reporting dates, without copying counts into the editorial topic. The same publication and reporting endpoint produce one proposal. Topic approval rechecks current authorization and the exact evidence set. Disconnecting the account or deleting measurements removes the observations and blocks approval of stale evidence.

Only daily views are included. Multi-metric ranking, automatic Vault ingestion and automatic editorial approval remain unavailable. The integrated fixture separately verifies minimum evidence, idempotency, account disconnect and source deletion with synthetic measurements. It makes no external publishing or analytics request.
