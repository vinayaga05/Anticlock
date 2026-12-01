ALTER TABLE mobile_users ADD COLUMN IF NOT EXISTS show_in_follow_suggestions boolean;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS show_in_follow_suggestions boolean;

CREATE TABLE IF NOT EXISTS follow_suggestion_dismissals (
  viewer_profile_type text NOT NULL CHECK (viewer_profile_type IN ('personal', 'business')),
  viewer_profile_id uuid NOT NULL,
  target_profile_type text NOT NULL CHECK (target_profile_type IN ('personal', 'business')),
  target_profile_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (viewer_profile_type, viewer_profile_id, target_profile_type, target_profile_id)
);

CREATE INDEX IF NOT EXISTS follow_suggestion_dismissals_expiry_idx ON follow_suggestion_dismissals (expires_at);

CREATE TABLE IF NOT EXISTS follow_suggestion_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  viewer_profile_type text NOT NULL CHECK (viewer_profile_type IN ('personal', 'business')),
  viewer_profile_id uuid NOT NULL,
  surface text NOT NULL CHECK (surface IN ('flash', 'search', 'similar')),
  seed_profile_type text CHECK (seed_profile_type IN ('personal', 'business')),
  seed_profile_id uuid,
  items jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (surface = 'similar' AND seed_profile_id IS NOT NULL AND seed_profile_type IS NOT NULL
    OR surface <> 'similar' AND seed_profile_id IS NULL AND seed_profile_type IS NULL)
);

CREATE INDEX IF NOT EXISTS follow_suggestion_pages_expiry_idx ON follow_suggestion_pages (expires_at);
