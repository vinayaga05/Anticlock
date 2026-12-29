-- Geographic source records and practitioner identities support directory matching.
-- Neither table is exposed by the public listing API.
CREATE TABLE IF NOT EXISTS local_directory_areas (
  area_key text PRIMARY KEY,
  parent_key text REFERENCES local_directory_areas(area_key) DEFERRABLE INITIALLY DEFERRED,
  district_code text,
  kind text NOT NULL CHECK (kind IN (
    'state', 'district', 'corporation', 'municipality', 'town_panchayat',
    'rural_block', 'village_panchayat', 'ward', 'ward_coverage_gap', 'search_area'
  )),
  name text NOT NULL,
  lgd_code text,
  ward_number text,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  source_url text NOT NULL,
  source_details jsonb NOT NULL DEFAULT '{}',
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (area_key <> parent_key)
);

CREATE INDEX IF NOT EXISTS local_directory_area_parent
  ON local_directory_areas (parent_key);
CREATE INDEX IF NOT EXISTS local_directory_area_district
  ON local_directory_areas (district_code, kind, lgd_code);

CREATE TABLE IF NOT EXISTS local_directory_practitioner_registrations (
  registration_council text NOT NULL,
  registration_number text NOT NULL,
  name text NOT NULL,
  registration_district text,
  qualification text,
  registered_on date,
  source_url text NOT NULL,
  PRIMARY KEY (registration_council, registration_number)
);
