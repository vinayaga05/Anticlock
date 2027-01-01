-- Render with render_import.py, then run the result with psql -X -f.
-- The default is a rollback rehearsal. Supply -v apply=on to commit.
\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply off
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL TIME ZONE 'UTC';
SELECT pg_advisory_xact_lock(hashtext('shop-directory-import'));
LOCK TABLE public.shop_directory_entries IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE py_shop_stage (
  source_id uuid PRIMARY KEY,
  name text NOT NULL,
  tamil_name text,
  category text NOT NULL,
  city text,
  address text,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  district text NOT NULL,
  source_url text NOT NULL UNIQUE,
  source_name text NOT NULL,
  license text NOT NULL,
  retrieved_at timestamptz NOT NULL,
  details jsonb NOT NULL
) ON COMMIT DROP;

COPY py_shop_stage FROM STDIN WITH (FORMAT csv);
-- PY_SHOPS_CSV --
\.

DO $$
BEGIN
  IF (SELECT count(*) FROM py_shop_stage) <> 640 OR EXISTS (
    SELECT 1
    FROM (VALUES ('Puducherry', 609), ('Karaikal', 22), ('Mahe', 8), ('Yanam', 1))
      AS expected(district, count)
    WHERE (SELECT count(*) FROM py_shop_stage s WHERE s.district = expected.district) <> expected.count
  ) THEN
    RAISE EXCEPTION 'Shop stage does not match the reviewed 640-record district counts';
  END IF;

  IF EXISTS (
    SELECT 1 FROM py_shop_stage
    WHERE btrim(name) = '' OR btrim(category) = ''
      OR source_name <> 'OpenStreetMap contributors' OR license <> 'ODbL-1.0'
      OR source_url !~ '^https://www[.]openstreetmap[.]org/(node|way|relation)/[1-9][0-9]*$'
      OR source_id::text !~ '^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      OR NOT isfinite(retrieved_at)
      OR jsonb_typeof(details) <> 'object'
      OR COALESCE(jsonb_typeof(details->'approximate'), '') <> 'boolean'
      OR COALESCE(btrim(details->>'shopTag'), '') = ''
      OR COALESCE(details->>'districtCode', '') <> CASE district
           WHEN 'Puducherry' THEN '600' WHEN 'Karaikal' THEN '598'
           WHEN 'Mahe' THEN '599' WHEN 'Yanam' THEN '601' ELSE '__invalid__'
         END
      OR NOT CASE district
           WHEN 'Puducherry' THEN latitude BETWEEN 11.8 AND 12.1 AND longitude BETWEEN 79.6 AND 79.9
           WHEN 'Karaikal' THEN latitude BETWEEN 10.85 AND 11.05 AND longitude BETWEEN 79.73 AND 79.91
           WHEN 'Mahe' THEN latitude BETWEEN 11.65 AND 11.78 AND longitude BETWEEN 75.49 AND 75.60
           WHEN 'Yanam' THEN latitude BETWEEN 16.69 AND 16.8 AND longitude BETWEEN 82.17 AND 82.26
           ELSE false
         END
  ) THEN
    RAISE EXCEPTION 'Invalid source, identity, coordinates or fields in reviewed shop stage';
  END IF;

  IF EXISTS (
    SELECT 1 FROM py_shop_stage s JOIN public.shop_directory_entries e ON e.source_id = s.source_id
    WHERE e.source_url IS DISTINCT FROM s.source_url
  ) OR EXISTS (
    SELECT 1 FROM py_shop_stage s JOIN public.shop_directory_entries e ON e.source_url = s.source_url
    WHERE e.source_id IS DISTINCT FROM s.source_id
  ) THEN
    RAISE EXCEPTION 'Staged URL or ID conflicts with an existing shop identity';
  END IF;
END
$$;

-- Keep complete old rows, including visibility, products, and Google fields.
CREATE TEMP TABLE py_shop_existing ON COMMIT DROP AS
SELECT source_id, to_jsonb(e) AS row_data FROM public.shop_directory_entries e;
ALTER TABLE py_shop_existing ADD PRIMARY KEY (source_id);

CREATE TEMP TABLE py_shop_inserted ON COMMIT DROP AS
WITH inserted AS (
  INSERT INTO public.shop_directory_entries
    (source_id, name, tamil_name, category, city, address, latitude, longitude, district,
     source_url, source_name, license, retrieved_at, details, visible, hours, merchant_products)
  SELECT s.source_id, s.name, s.tamil_name, s.category, s.city, s.address, s.latitude, s.longitude,
    s.district, s.source_url, s.source_name, s.license, s.retrieved_at, s.details, true,
    '[]'::jsonb, '[]'::jsonb
  FROM py_shop_stage s
  LEFT JOIN py_shop_existing e USING (source_id)
  WHERE e.source_id IS NULL
  RETURNING source_id, source_url, district
)
SELECT * FROM inserted;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM py_shop_existing old
    LEFT JOIN public.shop_directory_entries current_row USING (source_id)
    WHERE old.row_data IS DISTINCT FROM to_jsonb(current_row)
  ) OR
    (SELECT count(*) FROM public.shop_directory_entries) <>
      (SELECT count(*) FROM py_shop_existing) + (SELECT count(*) FROM py_shop_inserted) OR
    (SELECT count(*) FROM py_shop_stage s JOIN public.shop_directory_entries e
      ON e.source_id = s.source_id AND e.source_url = s.source_url) <> 640
  THEN
    RAISE EXCEPTION 'Import did not preserve every old shop and insert only the expected new identities';
  END IF;
END
$$;

SELECT count(*) AS pre_existing_rows,
  md5(COALESCE(string_agg(md5(row_data::text), '' ORDER BY source_id), '')) AS pre_existing_fingerprint
FROM py_shop_existing;
SELECT count(*) AS preserved_rows,
  md5(COALESCE(string_agg(md5(to_jsonb(e)::text), '' ORDER BY e.source_id), '')) AS preserved_fingerprint
FROM py_shop_existing old JOIN public.shop_directory_entries e USING (source_id);
SELECT s.district, count(*) AS staged, count(i.source_id) AS inserted, count(*) - count(i.source_id) AS skipped
FROM py_shop_stage s LEFT JOIN py_shop_inserted i USING (source_id)
GROUP BY s.district ORDER BY s.district;

\echo Inserted row receipt
COPY (
  SELECT i.source_id, i.source_url, i.district, md5(to_jsonb(e)::text) AS fingerprint
  FROM py_shop_inserted i JOIN public.shop_directory_entries e USING (source_id)
  ORDER BY i.source_id
) TO STDOUT WITH (FORMAT csv, HEADER true);

\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
