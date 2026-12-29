CREATE TABLE IF NOT EXISTS local_directory_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('business', 'practice')),
  name text NOT NULL,
  category text NOT NULL,
  subcategory text,
  district text NOT NULL,
  district_code text,
  local_body text,
  ward text,
  ward_code text,
  search_area text,
  location_evidence text,
  address text,
  phone text,
  email text,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  source_url text NOT NULL,
  source_name text NOT NULL,
  source_links text[] NOT NULL DEFAULT '{}',
  license text,
  source_observed_at timestamptz,
  registration_number text,
  registration_council text,
  rating double precision CHECK (rating BETWEEN 1 AND 5),
  review_count integer CHECK (review_count > 0),
  rating_source_url text,
  rating_source_name text,
  rating_license text,
  publishable boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  searchable tsvector GENERATED ALWAYS AS (
    to_tsvector('pg_catalog.simple', name || ' ' || category || ' ' || coalesce(subcategory, '')
      || ' ' || district || ' ' || coalesce(local_body, '') || ' ' || coalesce(search_area, ''))
  ) STORED,
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (num_nonnulls(rating, review_count, rating_source_url) IN (0, 3)),
  CHECK (NOT publishable OR nullif(btrim(license), '') IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS local_directory_public_order
  ON local_directory_listings (lower(name), id) WHERE publishable;
CREATE INDEX IF NOT EXISTS local_directory_public_district
  ON local_directory_listings (lower(district), lower(name), id) WHERE publishable;
CREATE INDEX IF NOT EXISTS local_directory_public_ward_code
  ON local_directory_listings (ward_code, lower(name), id) WHERE publishable AND ward_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS local_directory_public_category
  ON local_directory_listings (lower(category), lower(name), id) WHERE publishable;
CREATE INDEX IF NOT EXISTS local_directory_public_license
  ON local_directory_listings (license, lower(name), id) WHERE publishable;
CREATE INDEX IF NOT EXISTS local_directory_public_search
  ON local_directory_listings USING gin (searchable) WHERE publishable;
