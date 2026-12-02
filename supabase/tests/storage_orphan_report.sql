-- Read-only, sampled inventory. Reports canonical original objects older than one day without a known claim.
-- Use only where storage.objects exists. Derivatives and active uploads are outside this sample.
select o.id, o.created_at from storage.objects o
where o.bucket_id='cfa-private-media' and o.created_at<now()-interval '1 day'
 and o.name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}/source\.(mp4|wav|png|jpe?g|webp)$'
 and not exists(select 1 from public.asset_versions v where v.storage_path=o.name)
 and not exists(select 1 from public.media_upload_sessions u where u.object_path=o.name)
order by o.created_at,o.id limit 200;
