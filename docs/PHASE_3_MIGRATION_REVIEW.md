# Phase 3 readiness and migration review

## Phase 2 prerequisites

The reviewed GitHub main at `4b51f5a` includes Phase 1 Auth, workspace and project management, adaptive styling, and Phase 2 media catalog, upload, version history, and signed access. It includes versioned storyboard drafts and exact reviewed snapshots, multilingual timeline versions and raw master preview, and read-only queue and export catalogs.

No AI Video or Documentary Studio frontend, shared generation submitter or worker, provider adapter, transactional credit reservation and settlement service, mixed timeline renderer, or export artifact creation was present. Phase 3 generation and export integrations depend on those shared services. Hosted Auth, membership revocation, private storage, uploads, and live database schema remain unverified from this workspace. The network proxy rejected the staging hostname before reaching Supabase. The user previously reported successful sign-in from their machine.

## Supplied migration

[202611290003_creative_studios_brand.sql](../supabase/migrations/202611290003_creative_studios_brand.sql) matches the Phase 3 transaction in the previously supplied combined SQL. It requires the Phase 1 brands, projects, and membership helper, plus the Phase 2 media, asset version, and scene tables. The nine new tables enable RLS, grant authenticated brand-scoped reads, and grant writes to service_role only.

| Area | Schema support | Required service checks |
| --- | --- | --- |
| Image and Thumbnail | Studio drafts provide a project, studio type, and version number. Configuration is JSON. | Define typed draft payloads, independent variation lineage, immutable source/derived versions, and a reference to the approved or exported revision. The migration defines no dedicated image generation record or thumbnail variation table. |
| Carousel | Slides link to a draft and a same-brand asset version, with a unique position per draft. | Require the parent to be a carousel draft and validate positions, asset category, and layout. Export the exact saved draft and keep editable slide data intact. |
| Voiceover | Narration and language are tied to a project. Scene references must belong to the same project. Output versions must be in the same brand. | Validate audio output and pin narration to a reviewed blueprint version before submission. The scene link alone does not identify a specific reviewed snapshot. Keep language and audio version associations explicit. |
| Pronunciation | Language and term are unique per brand. | Normalize terms and language identifiers consistently before applying provider-specific pronunciation. |
| Brand Kit | Brand snapshots are numbered per brand. Asset links reference an exact brand snapshot and same-brand asset version. Templates store typed-by-convention configurations. | Require role-checked creation and editing. Save identity, voice, publishing defaults, and asset references as one immutable revision. Pin the exact revision in derived artifacts and approvals. Restrict the intended media type and prevent duplicate purpose rows where appropriate. |
| Media folders | A folder can reference a same-brand parent and hold unique same-brand media items. | Prevent folder cycles and enforce write roles in the shared Media Library. |
| Credits and provider jobs | No new worker, cost model, or credit operations. | Reuse Phase 2's future shared service. Use verified capabilities and pricing, an explicit approval step, and idempotent reservation and settlement. |

## Manual V2 staging instructions

You previously reported applying the combined SQL. If it completed successfully, the Phase 3 transaction is already installed. Run this read-only check before considering any migration.

```sql
select name, to_regclass('public.' || name) is not null as installed
from unnest(array[
  'studio_drafts', 'carousel_slides', 'voiceover_segments',
  'pronunciation_entries', 'brand_versions', 'brand_assets',
  'brand_templates', 'media_folders', 'media_folder_items'
]) as tables(name);
```

If all nine rows show installed, skip the standalone migration. If all are absent and the Phase 1 and Phase 2 prerequisites are confirmed, manually run the supplied standalone migration once in the dedicated V2 staging SQL Editor after approval. If results are mixed, inspect existing schema before running more SQL. No Supabase migration was executed as part of this review.
