-- Browser devices are independent of API publisher credentials.
CREATE TABLE IF NOT EXISTS studio_browser_pairings (
  token_hash text PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES mobile_auth_sessions(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS studio_browser_pair_expiry ON studio_browser_pairings(expires_at);
CREATE TABLE IF NOT EXISTS studio_browser_devices (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (business_id, id)
);
ALTER TABLE studio_browser_devices ADD COLUMN IF NOT EXISTS resume_capable boolean NOT NULL DEFAULT false;
ALTER TABLE studio_browser_devices ADD COLUMN IF NOT EXISTS resume_seen_at timestamptz;

-- Browser jobs never enter the existing provider API worker queue.
CREATE TABLE IF NOT EXISTS studio_browser_jobs (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL,
  draft_version integer NOT NULL CHECK (draft_version > 0),
  created_by uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  request_hash text NOT NULL,
  target jsonb NOT NULL CHECK (jsonb_typeof(target) = 'object'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  state text NOT NULL CHECK (state IN ('queued','leased','needs_attention','needs_verification','scheduled','processing','published','canceled')),
  checkpoint text NOT NULL DEFAULT 'not_started' CHECK (checkpoint IN ('not_started','upload_started','submit_started')),
  lease_id uuid,
  lease_device_id uuid REFERENCES studio_browser_devices(id) ON DELETE SET NULL,
  lease_until timestamptz,
  detail text,
  published_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,draft_id) REFERENCES social_studio_drafts(business_id,id) ON DELETE CASCADE,
  UNIQUE (business_id,id)
);
CREATE INDEX IF NOT EXISTS studio_browser_job_queue ON studio_browser_jobs(business_id,created_at) WHERE state IN ('queued','leased');
ALTER TABLE studio_browser_jobs ADD COLUMN IF NOT EXISTS processing_video_id text CHECK (processing_video_id ~ '^[A-Za-z0-9_-]{11}$');
ALTER TABLE studio_browser_jobs ADD COLUMN IF NOT EXISTS processing_check_at timestamptz;
CREATE INDEX IF NOT EXISTS studio_browser_processing_due ON studio_browser_jobs(processing_check_at)
  WHERE state='processing' AND processing_video_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS studio_browser_job_assets (
  business_id uuid NOT NULL,
  job_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  PRIMARY KEY (business_id,job_id,asset_id),
  FOREIGN KEY (business_id,job_id) REFERENCES studio_browser_jobs(business_id,id) ON DELETE CASCADE,
  CONSTRAINT studio_browser_job_assets_business_id_asset_id_fkey FOREIGN KEY (business_id,asset_id)
    REFERENCES social_studio_assets(business_id,id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE studio_browser_job_assets ALTER CONSTRAINT studio_browser_job_assets_business_id_asset_id_fkey DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS studio_browser_asset_usage ON studio_browser_job_assets(asset_id);
