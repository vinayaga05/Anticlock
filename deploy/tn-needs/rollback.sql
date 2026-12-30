-- Run only inside psql -X -1 -v ON_ERROR_STOP=1 with the verified receipt inserted at the marker.
SELECT pg_advisory_xact_lock(hashtext('local-directory-import'));
LOCK TABLE local_directory_listings IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE approved_rows (id uuid PRIMARY KEY, external_key text UNIQUE, fingerprint text);
COPY approved_rows FROM STDIN WITH (FORMAT csv);
-- RECEIPT--
\.
DO $$
BEGIN
  IF (SELECT count(*) FROM approved_rows) <> 9997 OR
    (SELECT count(*) FROM local_directory_listings WHERE external_key LIKE 'tn-needs-osm:%') <> 9997
    OR EXISTS (
      SELECT 1 FROM approved_rows a
      LEFT JOIN local_directory_listings l ON l.id=a.id AND l.external_key=a.external_key
      WHERE l.id IS NULL OR l.kind <> 'business' OR l.external_key NOT LIKE 'tn-needs-osm:%'
        OR l.source_name <> 'OpenStreetMap contributors' OR md5(to_jsonb(l)::text) IS DISTINCT FROM a.fingerprint
    ) THEN RAISE EXCEPTION 'Receipt mismatch. Stop for manual review.';
  END IF;
  DELETE FROM local_directory_listings l USING approved_rows a WHERE l.id=a.id;
  IF FOUND IS FALSE OR EXISTS (SELECT 1 FROM local_directory_listings WHERE external_key LIKE 'tn-needs-osm:%')
    THEN RAISE EXCEPTION 'Incomplete rollback.';
  END IF;
END $$;
