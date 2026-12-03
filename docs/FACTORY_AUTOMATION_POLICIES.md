# Factory automation policies

A brand manager can create an immutable series policy from **Schedule Manager → Automation Center**. New policies start disabled. Choose the eligible formats, dates, permitted scheduled episode counts, and missed-run policy. Existing occurrence references preserve their original policy and series revision. Making a new policy current blocks further dispatch by older policy revisions. It does not rewrite an approved production plan or remove verified output.

| Mode | Behavior |
| --- | --- |
| Manual | User starts production through existing episode controls. No automated production is attached to occurrences. |
| Editorial planning | Propose from an editor-verified Vault collection and wait for editorial action. |
| Assisted production | After editorial approval, create or reuse the pinned episode and zero-credit workflow draft. Subsequent provider requests and renders are user-driven. |
| Provider-free production | After editorial approval, prepare the episode and workflow, observe an approved exact plan, submit the existing renderer and follow its review status. |
| Autonomous paid | Unavailable. |

Schedule weekdays, IANA zone and active dates remain in the existing schedule. Run once today reuses the same schedule and local-date identity as recurrence. No second occurrence can be inserted that day. The default skips missed runs outside the 15-minute lookback. **Record missed run** records only today's missed occurrence as skipped. It does not produce prior-day backlog. The forecast returns an expected run time, subject to release, authorization and worker availability.

Pausing a schedule or superseding its policy blocks new eligible work. Cancelling a run blocks an unclaimed render associated with that run. An already claimed operation may finish, preserving its existing history. Use the renderer's established recovery and reconciliation controls.
