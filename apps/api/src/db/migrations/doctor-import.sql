CREATE TABLE IF NOT EXISTS doctor_import_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  instructions text NOT NULL DEFAULT 'Find individual doctors in the selected area. Use permitted sources with a record URL or stable source ID. Include only facts stated by the source. Leave unknown fields blank. Keep clinic information separate from a doctor identity.',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO doctor_import_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS doctor_import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id text NOT NULL,
  source_type smallint NOT NULL CHECK (source_type BETWEEN 1 AND 4),
  area_id text NOT NULL REFERENCES discovery_areas(id),
  scope jsonb NOT NULL,
  instructions text NOT NULL,
  prompt text NOT NULL DEFAULT '',
  queued_records jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  received integer NOT NULL DEFAULT 0,
  error text
);
CREATE INDEX IF NOT EXISTS doctor_import_run_history ON doctor_import_runs(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS doctor_import_queue ON doctor_import_runs(status,created_at,id)
  WHERE status IN ('queued','running');
CREATE UNIQUE INDEX IF NOT EXISTS doctor_import_one_running ON doctor_import_runs(status)
  WHERE status='running';

-- Reuse the directory UUID as the permanent doctor ID. Ingestion does not publish profiles.
CREATE TABLE IF NOT EXISTS doctor_import_profiles (
  doctor_id uuid PRIMARY KEY REFERENCES provider_candidates(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  primary_source_id text NOT NULL,
  source_type smallint NOT NULL CHECK (source_type BETWEEN 1 AND 4),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS doctor_import_specialty ON doctor_import_profiles ((lower(data->>'specialty')));
ALTER TABLE doctor_import_profiles ADD COLUMN IF NOT EXISTS admin_fields text[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS doctor_import_keys (
  lookup_key text NOT NULL,
  doctor_id uuid NOT NULL REFERENCES doctor_import_profiles(doctor_id) ON DELETE CASCADE,
  PRIMARY KEY (lookup_key,doctor_id)
);
CREATE INDEX IF NOT EXISTS doctor_import_doctor_keys ON doctor_import_keys(doctor_id);
CREATE TABLE IF NOT EXISTS doctor_import_sources (
  source_id text NOT NULL,
  source_ref text NOT NULL,
  doctor_id uuid NOT NULL REFERENCES provider_candidates(id) ON DELETE CASCADE,
  source_type smallint NOT NULL CHECK (source_type BETWEEN 1 AND 4),
  source_label text NOT NULL,
  permission_ref text NOT NULL,
  source_url text,
  first_imported_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id,source_ref)
);
CREATE INDEX IF NOT EXISTS doctor_import_provenance ON doctor_import_sources(doctor_id);
CREATE INDEX IF NOT EXISTS doctor_import_legacy_osm_reference
  ON provider_candidates(source_ref) WHERE source='openstreetmap';
CREATE TABLE IF NOT EXISTS doctor_import_items (
  run_id uuid NOT NULL REFERENCES doctor_import_runs(id) ON DELETE CASCADE,
  item_number int NOT NULL,
  name text,
  doctor_id uuid,
  outcome text NOT NULL CHECK(outcome IN ('created','updated','unchanged','possible_duplicate','invalid','failed')),
  reason text NOT NULL,
  PRIMARY KEY(run_id,item_number)
);
CREATE TABLE IF NOT EXISTS doctor_import_duplicates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES doctor_import_runs(id),
  source_id text NOT NULL,
  source_ref text NOT NULL,
  source_label text NOT NULL,
  permission_ref text NOT NULL,
  record jsonb,
  name text NOT NULL,
  candidate_ids uuid[] NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text CHECK (resolution IN ('link','create','dismiss')),
  doctor_id uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS doctor_import_open_duplicate ON doctor_import_duplicates(source_id,source_ref)
  WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS doctor_import_duplicate_queue ON doctor_import_duplicates(created_at DESC,id DESC)
  WHERE resolved_at IS NULL;
ALTER TABLE doctor_import_items ADD COLUMN IF NOT EXISTS review_id uuid REFERENCES doctor_import_duplicates(id);
ALTER TABLE doctor_import_duplicates ADD COLUMN IF NOT EXISTS record_hash text;
CREATE INDEX IF NOT EXISTS doctor_import_duplicate_dismissals
  ON doctor_import_duplicates(source_id,source_ref,record_hash) WHERE resolution='dismiss';

CREATE TABLE IF NOT EXISTS doctor_import_uploads (
  asset_id uuid PRIMARY KEY REFERENCES media_assets(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES doctor_import_profiles(doctor_id) ON DELETE CASCADE
);
