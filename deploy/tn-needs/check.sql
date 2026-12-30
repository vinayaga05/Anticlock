SELECT count(*) AS total, count(DISTINCT district) AS districts,
 count(*) FILTER(WHERE publishable) AS published,
 count(*) FILTER(WHERE details->>'availability'='unknown') AS unknown_availability,
 count(*) FILTER(WHERE details->>'recordType'='employment_agency') AS agencies,
 count(*) FILTER(WHERE details->>'recordType'='property_business') AS property_businesses,
 count(*) FILTER(WHERE details->'image' IS NOT NULL AND details->'image'<>'null'::jsonb) AS images,
 count(*) FILTER(WHERE rating IS NOT NULL OR ward_code IS NOT NULL OR ward IS NOT NULL) AS ratings_or_wards,
 count(*) FILTER(WHERE source_observed_at=(details->>'retrievedAt')::timestamptz AND details->>'sourceUpdatedAt' IS NOT NULL) AS dated
FROM local_directory_listings WHERE external_key LIKE 'tn-needs-osm:%';
SELECT count(*),md5(string_agg(md5(to_jsonb(l)::text),'' ORDER BY id))
FROM local_directory_listings l WHERE kind='practice';
