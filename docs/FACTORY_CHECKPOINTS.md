# Factory checkpoints

| Checkpoint | Evidence |
| --- | --- |
| Topic and research | Approved Factory topic, pinned Vault evidence and existing Research Studio reference when available |
| Storyboard, script and production inputs | Exact reviewed storyboard revision plus the immutable Factory plan hash. Reviewers see the script and storyboard-derived subtitle cues before approving. |
| Render dispatch | Current workspace opt-in, stage identity, applicant role, reviewer role and beta eligibility. Source checksums, latest plan and storyboard are revalidated. |
| Verified result | Existing render plan, authoritative attempt state, verified MP4 version, byte count and SHA-256 |
| Final approval | Existing Approval Center request and decision with matching checksum and export revision |

Review changes append history. Revoking or superseding the plan prevents queued work from being newly claimed and prevents later publishing handoff through existing eligibility checks. A render already claimed may finish, preserving its historical bytes. Revocation does not retract those bytes. The standard render cancellation RPC applies to unclaimed jobs.

Separate human checkpoints for automated research assertions, per-scene spending offers, thumbnail approval, music rights and publication metadata are not introduced by this path. Existing review rules still govern those tools.

## Phase 8C.2 scene production

See the [updated capability matrix](PHASE_8C2_COMPLETION.md) and the [staging setup and scene assembly walkthrough](FACTORY_MULTI_SCENE_ASSEMBLY.md).
