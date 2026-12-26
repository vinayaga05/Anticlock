-- Draft IDs are chosen by the client so a lost create response can be retried.
CREATE TABLE IF NOT EXISTS social_studio_drafts (
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  created_by uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, id)
);
CREATE INDEX IF NOT EXISTS studio_drafts_recent ON social_studio_drafts(business_id, updated_at DESC, id DESC);

-- A pending row precedes the object write so a crash cannot orphan a private upload.
-- Keep the key after business deletion until the cleanup worker removes the bytes.
CREATE TABLE IF NOT EXISTS social_studio_assets (
  id uuid PRIMARY KEY,
  business_id uuid REFERENCES providers(id) ON DELETE SET NULL,
  uploaded_by uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  object_key text NOT NULL UNIQUE,
  storage text NOT NULL CHECK (storage IN ('r2','local')),
  checksum text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','video/mp4')),
  byte_size integer NOT NULL CHECK (byte_size > 0),
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  duration_ms integer CHECK (duration_ms > 0),
  ready boolean NOT NULL DEFAULT false,
  touched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, id)
);
CREATE INDEX IF NOT EXISTS studio_assets_age ON social_studio_assets(touched_at);
CREATE INDEX IF NOT EXISTS studio_assets_checksum ON social_studio_assets(business_id, checksum) WHERE ready;
CREATE TABLE IF NOT EXISTS social_studio_draft_assets (
  business_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  PRIMARY KEY (business_id, draft_id, position),
  UNIQUE (business_id, draft_id, asset_id),
  FOREIGN KEY (business_id, draft_id) REFERENCES social_studio_drafts(business_id, id) ON DELETE CASCADE,
  FOREIGN KEY (business_id, asset_id) REFERENCES social_studio_assets(business_id, id)
);
CREATE INDEX IF NOT EXISTS studio_asset_usage ON social_studio_draft_assets(asset_id);

-- One external identity can be connected to only one Knock business at a time.
-- Disconnect deletes the row (including credentials). Consent history is in audit_logs.
CREATE TABLE IF NOT EXISTS social_studio_connections (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('facebook','instagram','youtube')),
  external_id text NOT NULL,
  name text NOT NULL,
  scopes text[] NOT NULL,
  tasks text[] NOT NULL,
  grant_fingerprint text NOT NULL,
  credentials text NOT NULL,
  config_id text NOT NULL,
  connected_by uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  needs_reconnect boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  checked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id),
  UNIQUE (business_id, id)
);
CREATE INDEX IF NOT EXISTS studio_connection_grant ON social_studio_connections(grant_fingerprint);
ALTER TABLE social_studio_connections ADD COLUMN IF NOT EXISTS next_check_at timestamptz
  NOT NULL DEFAULT (now() + interval '7 days');
CREATE INDEX IF NOT EXISTS studio_youtube_recheck ON social_studio_connections(next_check_at)
  WHERE provider='youtube' AND NOT needs_reconnect;
CREATE INDEX IF NOT EXISTS studio_youtube_retention ON social_studio_connections(checked_at)
  WHERE provider='youtube';

-- Claim state before any network request. The encrypted verifier is replaced by
-- encrypted candidates on success. Selection and connection commit atomically.
CREATE TABLE IF NOT EXISTS social_studio_oauth (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES mobile_auth_sessions(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('facebook','instagram','youtube')),
  config_id text NOT NULL,
  reconnect_id uuid,
  state_hash text UNIQUE,
  payload text NOT NULL,
  ready boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (business_id, reconnect_id) REFERENCES social_studio_connections(business_id,id) ON DELETE CASCADE,
  UNIQUE (business_id, session_id),
  CHECK (NOT ready OR state_hash IS NULL)
);
CREATE INDEX IF NOT EXISTS studio_oauth_expiry ON social_studio_oauth(expires_at);

-- The approval id is also the client retry key. Only delivery state changes after approval.
CREATE TABLE IF NOT EXISTS social_studio_revisions (
  business_id uuid NOT NULL,
  id uuid NOT NULL,
  draft_id uuid NOT NULL,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  request_hash text NOT NULL,
  approved_by uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  scheduled_at timestamptz,
  zone text NOT NULL,
  schedule_consent boolean NOT NULL CHECK (schedule_consent = (scheduled_at IS NOT NULL)),
  youtube_consent boolean NOT NULL,
  PRIMARY KEY (business_id,id),
  UNIQUE (business_id,id,draft_id,version),
  FOREIGN KEY (business_id,draft_id) REFERENCES social_studio_drafts(business_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS studio_approval_history ON social_studio_revisions(business_id,approved_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS social_studio_revision_assets (
  business_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  PRIMARY KEY (business_id,revision_id,asset_id),
  FOREIGN KEY (business_id,revision_id) REFERENCES social_studio_revisions(business_id,id) ON DELETE CASCADE,
  FOREIGN KEY (business_id,asset_id) REFERENCES social_studio_assets(business_id,id)
);
CREATE INDEX IF NOT EXISTS studio_frozen_media ON social_studio_revision_assets(asset_id);

CREATE TABLE IF NOT EXISTS social_studio_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  version integer NOT NULL,
  connection_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('facebook','instagram','youtube')),
  external_id text NOT NULL,
  account_name text NOT NULL,
  state text NOT NULL CHECK (state IN ('scheduled','queued','processing','uploaded','submitted','published','failed','needs_reconnect','review','canceled')),
  next_at timestamptz NOT NULL,
  started_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  lease_until timestamptz,
  in_flight boolean NOT NULL DEFAULT false,
  failures integer NOT NULL DEFAULT 0,
  steps integer NOT NULL DEFAULT 0,
  progress jsonb NOT NULL DEFAULT '{}',
  remote_id text,
  native_url text,
  detail text,
  FOREIGN KEY (business_id,revision_id,draft_id,version)
    REFERENCES social_studio_revisions(business_id,id,draft_id,version) ON DELETE CASCADE,
  UNIQUE (revision_id,business_id,connection_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS studio_approved_destination
  ON social_studio_targets(business_id,draft_id,version,provider,external_id) WHERE state<>'canceled';
CREATE UNIQUE INDEX IF NOT EXISTS studio_post_owner
  ON social_studio_targets(provider,external_id,remote_id) WHERE remote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS studio_dispatch_due ON social_studio_targets(next_at)
  WHERE state IN ('scheduled','queued','processing','uploaded','submitted');
CREATE INDEX IF NOT EXISTS studio_account_jobs ON social_studio_targets(business_id,connection_id);
CREATE TABLE IF NOT EXISTS social_studio_attempts (
  lease uuid PRIMARY KEY,
  target_id uuid NOT NULL REFERENCES social_studio_targets(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  result text,
  provider_request_id text
);

-- Also covers a disconnect through credential expiry or account deletion.
CREATE OR REPLACE FUNCTION studio_stop_connection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE social_studio_targets SET
    state=CASE WHEN in_flight OR state='submitted' OR progress ? 'post' THEN 'review' ELSE 'canceled' END,
    detail='Account disconnected. Verify any submitted post at the provider.',
    lease=NULL, lease_until=NULL, updated_at=now(), progress=progress-'session'
    WHERE business_id=OLD.business_id AND connection_id=OLD.id AND state NOT IN ('published','canceled','review');
  IF OLD.provider='youtube' THEN
    UPDATE social_studio_targets SET account_name='Disconnected channel',external_id=connection_id::text,
      remote_id=NULL,native_url=NULL,progress='{}'
      WHERE business_id=OLD.business_id AND connection_id=OLD.id;
  END IF;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER studio_stop_connection AFTER DELETE ON social_studio_connections
  FOR EACH ROW EXECUTE FUNCTION studio_stop_connection();

-- Counts only. Prompts, suggestions, and attachment data never enter this table.
CREATE TABLE IF NOT EXISTS social_studio_ai_usage (
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  usage_day date NOT NULL,
  used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (business_id,usage_day)
);
CREATE INDEX IF NOT EXISTS studio_ai_usage_retention ON social_studio_ai_usage(usage_day);
