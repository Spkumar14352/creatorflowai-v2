# Product import

Use the manual product form, or paste CSV or a structured JSON array into **Products → Import product records**. Preview the records, then confirm the transaction. Limits are 25 products and 64 KiB per batch. Required CSV headers are `sku,name,type,description,expectedRevision`. Accepted optional headers are `category,currency,priceMinor,units,url`. CSV supports quoted commas, line breaks and escaped double quotes. JSON also supports `media` with verified UUIDs and `rights` set to `authorized`.

The server validates scope, SKU deduplication, field bounds and revision conflicts. A failed batch rolls back. No outside URLs are fetched and imports create no provider or publication requests. Custom column mapping and ProdXMart synchronization are pending.
