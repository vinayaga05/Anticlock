COPY (
  SELECT id, external_key, md5(to_jsonb(l)::text) AS fingerprint
  FROM local_directory_listings l
  WHERE external_key LIKE 'tn-needs-osm:%'
  ORDER BY external_key
) TO STDOUT WITH (FORMAT csv);
