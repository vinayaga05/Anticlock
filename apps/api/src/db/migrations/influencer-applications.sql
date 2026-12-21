CREATE TABLE IF NOT EXISTS influencer_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile_user_id uuid NOT NULL UNIQUE REFERENCES mobile_users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'changes_requested', 'approved', 'rejected', 'suspended')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  legal_name text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('passport', 'driving_licence')),
  consent_version text NOT NULL,
  reason text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  identity_verified_at timestamptz,
  CHECK (status <> 'approved' OR identity_verified_at IS NOT NULL)
);

-- Mobile profiles do not collect an email address. Existing applications may
-- retain one, while new applications derive only the profile name and phone.
ALTER TABLE influencer_applications ALTER COLUMN email DROP NOT NULL;
ALTER TABLE influencer_applications ADD COLUMN IF NOT EXISTS date_of_birth date;
ALTER TABLE influencer_applications ADD COLUMN IF NOT EXISTS photo_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS influencer_applications_queue_idx ON influencer_applications (status, submitted_at, id);

CREATE TABLE IF NOT EXISTS influencer_application_evidence (
  application_id uuid PRIMARY KEY REFERENCES influencer_applications(id) ON DELETE CASCADE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png')),
  ciphertext text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS influencer_application_evidence_expiry_idx ON influencer_application_evidence (expires_at);

CREATE TABLE IF NOT EXISTS influencer_application_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES influencer_applications(id) ON DELETE CASCADE,
  actor_id uuid,
  version integer NOT NULL CHECK (version > 0),
  event text NOT NULL CHECK (event IN ('submitted', 'identity_viewed', 'evidence_expired', 'approve', 'request_changes', 'reject', 'suspend')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS influencer_application_events_history_idx
  ON influencer_application_events (application_id, created_at DESC, id);
