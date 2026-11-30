# Batch B staging setup

## Check staging first

Run this read-only preflight in the dedicated V2 project.

```sql
select relation, to_regclass(relation) is not null as installed
from unnest(array['public.studio_drafts','public.carousel_slides','public.voiceover_segments',
  'public.pronunciation_entries','public.brand_versions','public.brand_assets','public.brand_templates',
  'public.production_reservations','public.timeline_versions','public.asset_versions']) names(relation);

select signature, to_regprocedure(signature) is not null as installed
from unnest(array[
 'public.cfa_submit_scene(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid)',
 'public.cfa_export_raw_master(uuid,uuid,uuid)',
 'public.cfa_request_timeline_render(uuid,uuid,uuid)',
 'public.cfa_save_creative_draft(uuid,uuid,text,uuid,jsonb,uuid)'
]) procedures(signature);

select id, public from storage.buckets where id = 'cfa-private-media';
```

It checks the Phase 3 source tables, private bucket, and these Batch A migration markers:

| Existing migration | Marker |
| --- | --- |
| 202611300005_phase_2_production_queue | `production_reservations` and `cfa_submit_scene` |
| 202611300006_phase_2_raw_master_export | `cfa_export_raw_master` |
| 202611300007_phase_2_timeline_render | `cfa_request_timeline_render` |

The combined handoff includes the original creative tables. If the original tables are all present, skip the original Phase 3 migration. If a Batch A migration is missing, review the [Batch A setup](BATCH_A.md) and apply only the missing dependencies in order. If markers conflict with a partial installation, inspect the schema before applying more SQL.

After the prerequisite checks pass, manually run these incremental files once, in this order:

1. [Creative workflows](../supabase/migrations/202611300008_phase_3_creative_workflows.sql)
2. [Shared creative queue](../supabase/migrations/202611300009_phase_3_shared_creative_queue.sql)

No migration is run by the app or CI. A read-only verification run against the hosted Supabase project was blocked from the cloud workspace.

## Application and workers

Use the existing browser Supabase variables. No new browser secrets are needed. Deploy the existing private `media-upload` and `media-download` Edge Functions to V2 staging if they are missing. Use Batch A's existing trusted Node worker, credentials, FFmpeg, and scheduler.

Creative Replicate offers use an enabled, verified pinned model and price in the existing provider config. Configure only models whose actual API inputs, commercial terms, and output formats have been verified.

- **Images:** Use capability `image_generate`, unit `credit_per_image`, and `input_profile: "prompt"`. The worker accepts one PNG, JPEG, or WebP result from the approved provider CDN. Set `send_aspect_ratio` only for supported input and values.
- **Narration:** Use capability `audio_narration`, unit `credit_per_narration`, and `input_profile: "text"`. Configure `languages` as the verified array of language codes. The worker accepts a single WAV result. Optional `send_language`, `send_voice` with a configured `voice`, and `send_speed` apply only to models accepting those exact input keys. The saved voice preference documents the draft. The verified offer determines the actual voice.
- Set `worker_ready: true` only with verified pricing, funded staging credits, and a configured worker. A manager with workspace billing authority must explicitly approve the quote. Keep `REPLICATE_API_TOKEN` and `SUPABASE_SERVICE_ROLE_KEY` server-side.

Generation uses an exact saved creative draft. No model or provider is advertised unless it has a current verified offer. Output is validated and registered as a new Media Library asset before settlement. Failed or ambiguous jobs use the existing reconciliation commands, and the original scene workflow uses the same reservation helper.

## Staging walkthrough

1. Create a second brand in Brand Kit, create an identity revision with verified logo or outro media, and make a thumbnail or carousel template from it. Confirm the first brand retains its own versions.
2. Open an active project. Save and reload Image, Thumbnail, Carousel and Voiceover drafts. Check an older design version retains its pinned Brand Kit and media references after later changes.
3. Download a 1280 × 720 thumbnail in PNG/JPEG and a carousel in PNG/PDF/ZIP. These files are rendered in the browser from the saved draft. The user can re-upload supported images through the Media Library. Browser exports are currently separate from the server's Export Center artifact history.
4. Generate an image and a WAV using configured offers, or upload a WAV through private media. Open its signed preview, verify the waveform and browser-measured duration, and select **Add saved audio to language timeline**. Confirm the new language version has the expected voiceover and preserves the raw visual master.
5. Use a second account with another brand and a view-only member. Check read isolation, blocked writes, unavailable cross-brand assets, and paid submission denial. Verify user permissions in both Supabase and the browser.

## Remaining limits

Production credentials, hosted SQL application, download permissions, provider latency and billing remain to be verified on staging. Creative generation supports text input only. Image-to-image, inpainting, outpainting, upscaling, provider preview/voice catalogs, pronunciation injection into provider synthesis, AI thumbnail assessment, automatic carousel copy, and server-side creative export artifacts are unavailable. The narration editor imports the latest reviewed storyboard narration as text. It does not regenerate individual scenes. Design presets use the saved draft’s text, colors, media and type controls. Carousel supports drag-and-drop and keyboard-accessible reorder buttons.
