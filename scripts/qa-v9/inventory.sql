-- Read-only, no object bodies or filenames in output. Save the result as a JSON array.
select b.id bucket,b.public,count(o.id)::int objects,
 coalesce(sum((o.metadata->>'size')::bigint),0)::text bytes,
 max((o.metadata->>'size')::bigint) largest,
 encode(sha256(convert_to(coalesce(string_agg(
   encode(sha256(convert_to(o.name,'UTF8')),'hex')||':'||
   (o.metadata->>'size')::bigint::text||':'||
   floor(extract(epoch from o.updated_at)*1000)::bigint::text,
   E'\n' order by encode(sha256(convert_to(o.name,'UTF8')),'hex') collate "C"
 ),''),'UTF8')),'hex') fingerprint
from storage.buckets b left join storage.objects o on o.bucket_id=b.id
group by 1,2 order by 1;
