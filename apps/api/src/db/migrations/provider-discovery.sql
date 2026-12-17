-- Research data is intentionally separate from provider applications and profiles.
CREATE TABLE IF NOT EXISTS discovery_areas (
  id text PRIMARY KEY,
  parent_id text REFERENCES discovery_areas(id),
  kind text NOT NULL CHECK (kind IN ('territory','district','city','ward','locality')),
  name text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  source text NOT NULL,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  radius_m integer CHECK (radius_m BETWEEN 100 AND 20000),
  geometry_source text,
  revision integer NOT NULL DEFAULT 0,
  CHECK (num_nonnulls(latitude, longitude, radius_m, geometry_source) IN (0,4))
);

INSERT INTO discovery_areas (id,parent_id,kind,name,aliases,source) VALUES
  ('py',NULL,'territory','Puducherry','{Pondicherry}','https://lad.py.gov.in/'),
  ('py-pdy','py','district','Puducherry','{Pondicherry}','https://lad.py.gov.in/'),
  ('py-pdy-city','py-pdy','city','Puducherry','{Pondicherry,Pondy}','https://lad.py.gov.in/puducherry-municipality'),
  ('py-pdy-white-town','py-pdy-city','locality','White Town','{"Ville Blanche"}','Pilot brief')
ON CONFLICT DO NOTHING;

INSERT INTO discovery_areas (id,parent_id,kind,name,source)
SELECT 'py-pdy-ward-' || lpad(n::text,2,'0'), 'py-pdy-city','ward',ward,
  'https://sec.py.gov.in/pondicherry-municipality-ward-maps'
FROM unnest(ARRAY[
  'Muthialpet (West)','Muthialpet (East)','Solai Nagar','Vaithikuppam','V.O.C. Nagar',
  'Thiruvalluvar Nagar','Perumal Koil','Kurusukuppam','Raj Bhavan','Cathedral',
  'Goubert Nagar','Elango Nagar','Pudupalayam','Pillaithottam','Sakthi Nagar',
  'Anna Nagar','Nellithope','Orleanpet','Vanarapet','Periapalli','Vambakeerapalayam',
  'Colas Nagar','Nethaji Nagar','Viduthalai Nagar','Mudaliarpet','Bharathidasan Nagar',
  'Ozhandai Keerapalayam (East)','Ozhandai Keerapalayam (West)','Nainar Mandapam',
  'Thengaithittu','Murungapakkam (East)','Murungapakkam (West)','Kombakkam'
]) WITH ORDINALITY AS names(ward,n) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS discovery_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id text NOT NULL REFERENCES discovery_areas(id),
  category_id text NOT NULL REFERENCES service_categories(id),
  variant text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','collecting','reviewed')),
  evidence text,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 0,
  UNIQUE(area_id,category_id,variant)
);

CREATE TABLE IF NOT EXISTS provider_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id text NOT NULL REFERENCES discovery_areas(id),
  category_id text NOT NULL REFERENCES service_categories(id),
  source_kind text NOT NULL CHECK(source_kind IN ('partner','licensed','provider','public')),
  source text NOT NULL,
  source_ref text NOT NULL,
  permission_ref text NOT NULL,
  observed_at timestamptz NOT NULL,
  imported_by uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  name text NOT NULL,
  name_key text NOT NULL,
  specialty text,
  phone text,
  website text,
  address text NOT NULL,
  address_key text NOT NULL,
  pincode text CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  latitude double precision CHECK(latitude BETWEEN -90 AND 90),
  longitude double precision CHECK(longitude BETWEEN -180 AND 180),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  status text NOT NULL DEFAULT 'candidate' CHECK(status IN ('candidate','shortlisted','rejected')),
  decision_reason text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  UNIQUE(source_kind,source,source_ref,category_id)
);
CREATE INDEX IF NOT EXISTS provider_candidate_queue ON provider_candidates(status, imported_at, id);
CREATE INDEX IF NOT EXISTS provider_candidate_name ON provider_candidates(name_key);
CREATE INDEX IF NOT EXISTS provider_candidate_phone ON provider_candidates(phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS provider_candidate_website ON provider_candidates(website) WHERE website IS NOT NULL;
CREATE INDEX IF NOT EXISTS provider_candidate_address ON provider_candidates(address_key);
CREATE TABLE IF NOT EXISTS provider_candidate_details (
  candidate_id uuid PRIMARY KEY REFERENCES provider_candidates(id) ON DELETE CASCADE,
  photo_url text,
  qualification text,
  experience text,
  opening_hours text,
  consultation_hours text,
  consultation_source_url text,
  source_url text NOT NULL,
  observed_at timestamptz NOT NULL
);
ALTER TABLE provider_candidate_details ADD COLUMN IF NOT EXISTS photo_url text;
ALTER TABLE provider_candidate_details ADD COLUMN IF NOT EXISTS qualification text;
ALTER TABLE provider_candidate_details ADD COLUMN IF NOT EXISTS experience text;
ALTER TABLE provider_candidate_details ADD COLUMN IF NOT EXISTS consultation_hours text;
ALTER TABLE provider_candidate_details ADD COLUMN IF NOT EXISTS consultation_source_url text;
DO $$ BEGIN
  ALTER TABLE provider_candidates DROP CONSTRAINT IF EXISTS provider_candidates_source_kind_check;
  ALTER TABLE provider_candidates ADD CONSTRAINT provider_candidates_source_kind_check
    CHECK(source_kind IN ('partner','licensed','provider','public'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE INDEX IF NOT EXISTS discovery_offering_category ON provider_service_offerings(category_id,provider_id);

-- Only confirmed public locations qualify. Malformed legacy JSON must not break inserts/search.
CREATE OR REPLACE FUNCTION discovery_coordinate(profile jsonb, axis text)
RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN profile #> '{common,location,pinConfirmed}' = 'true'::jsonb
    AND profile #> '{common,services,atLocation}' = 'true'::jsonb
    AND val ~ '^[+-]?[0-9]{1,3}([.][0-9]{1,20})?$'
    THEN CASE WHEN abs(val::double precision) <= CASE WHEN axis = 'latitude' THEN 90 ELSE 180 END
      THEN val::double precision END END
  FROM (SELECT btrim(profile #>> ARRAY['common','location',axis]) AS val) v
$$;
CREATE INDEX IF NOT EXISTS discovery_provider_pin ON providers ((public_profile #>> '{common,location,pincode}'));

-- Private review media stays linked when a candidate is shortlisted.
CREATE TABLE IF NOT EXISTS provider_candidate_media (
  candidate_id uuid NOT NULL REFERENCES provider_candidates(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  selected_by uuid NOT NULL,
  selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (candidate_id, asset_id)
);
CREATE INDEX IF NOT EXISTS discovery_media_asset ON provider_candidate_media(asset_id);

-- Google content is never persisted. Retain Place IDs and our lookup schedule only.
CREATE TABLE IF NOT EXISTS discovery_photo_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  automatic boolean NOT NULL DEFAULT true,
  refresh_hours integer NOT NULL DEFAULT 168 CHECK (refresh_hours BETWEEN 0 AND 8760),
  retry_hours integer NOT NULL DEFAULT 24 CHECK (retry_hours BETWEEN 1 AND 720),
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO discovery_photo_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS discovery_place_lookup (
  candidate_id uuid PRIMARY KEY REFERENCES provider_candidates(id) ON DELETE CASCADE,
  input_hash text NOT NULL,
  place_id text,
  checked_at timestamptz,
  retry_from timestamptz
);

-- Public profiles have a distinct identity from private review candidates.
CREATE TABLE IF NOT EXISTS marketplace_place_lookup (
  provider_id uuid PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
  input_hash text NOT NULL,
  place_id text,
  checked_at timestamptz,
  retry_from timestamptz
);
