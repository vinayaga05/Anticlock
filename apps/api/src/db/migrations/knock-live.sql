CREATE TABLE IF NOT EXISTS knock_live_settings (
  id text PRIMARY KEY CHECK (id = 'global'),
  enabled boolean NOT NULL DEFAULT false,
  reconnect_grace_seconds integer NOT NULL DEFAULT 90 CHECK (reconnect_grace_seconds BETWEEN 30 AND 300),
  viewer_capacity integer CHECK (viewer_capacity BETWEEN 1 AND 10000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT enabled OR viewer_capacity IS NOT NULL)
);
INSERT INTO knock_live_settings (id) VALUES ('global') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS knock_live_host_eligibility (
  profile_type text NOT NULL CHECK (profile_type IN ('personal', 'business')),
  profile_id uuid NOT NULL,
  approved boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (profile_type, profile_id)
);

CREATE TABLE IF NOT EXISTS knock_live_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_request_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  host_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  host_profile_type text NOT NULL CHECK (host_profile_type IN ('personal', 'business')),
  host_profile_id uuid NOT NULL,
  audience text NOT NULL CHECK (audience IN ('public', 'followers')),
  practice boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'backstage' CHECK (status IN ('backstage', 'starting', 'live', 'ending', 'ended', 'failed', 'canceled')),
  comments_enabled boolean NOT NULL DEFAULT true,
  started_at timestamptz,
  ended_at timestamptz,
  host_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  peak_viewer_count integer NOT NULL DEFAULT 0 CHECK (peak_viewer_count >= 0),
  comment_count integer NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  reaction_count integer NOT NULL DEFAULT 0 CHECK (reaction_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (host_user_id, client_request_id)
);
ALTER TABLE knock_live_sessions ADD COLUMN IF NOT EXISTS test_viewer_user_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS knock_live_one_active_host_idx ON knock_live_sessions(host_user_id)
  WHERE status IN ('backstage', 'starting', 'live', 'ending');
CREATE INDEX IF NOT EXISTS knock_live_active_idx ON knock_live_sessions(host_heartbeat_at, id)
  WHERE status IN ('backstage', 'starting', 'live', 'ending');
CREATE INDEX IF NOT EXISTS knock_live_discovery_idx ON knock_live_sessions(started_at DESC, id)
  WHERE status = 'live' AND NOT practice;
CREATE INDEX IF NOT EXISTS knock_live_profile_discovery_idx ON knock_live_sessions(host_profile_type, host_profile_id, started_at DESC)
  WHERE status = 'live' AND NOT practice;

CREATE TABLE IF NOT EXISTS knock_live_participants (
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  profile_type text NOT NULL CHECK (profile_type IN ('personal', 'business')),
  profile_id uuid NOT NULL,
  lease_expires_at timestamptz,
  first_joined_at timestamptz,
  restricted_at timestamptz,
  removed_at timestamptz,
  provider_revoked_at timestamptz,
  PRIMARY KEY (session_id, user_id)
);
CREATE INDEX IF NOT EXISTS knock_live_participants_lease_idx ON knock_live_participants(session_id, lease_expires_at)
  WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS knock_live_participants_revocation_idx ON knock_live_participants(session_id)
  WHERE removed_at IS NOT NULL AND provider_revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS knock_live_viewer_connections (
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  connection_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (session_id, user_id, connection_id)
);
CREATE INDEX IF NOT EXISTS knock_live_viewer_connections_capacity_idx ON knock_live_viewer_connections(session_id, expires_at);

CREATE TABLE IF NOT EXISTS knock_live_session_moderators (
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (session_id, user_id)
);

CREATE TABLE IF NOT EXISTS knock_live_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  profile_type text NOT NULL CHECK (profile_type IN ('personal', 'business')),
  profile_id uuid NOT NULL,
  client_request_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  pinned_at timestamptz,
  deleted_at timestamptz,
  UNIQUE (session_id, user_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS knock_live_comments_session_recent_idx ON knock_live_comments(session_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS knock_live_comments_rate_idx ON knock_live_comments(session_id, user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS knock_live_comments_one_pin_idx ON knock_live_comments(session_id) WHERE pinned_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS knock_live_reactions (
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  client_request_id uuid NOT NULL,
  reaction text NOT NULL CHECK (reaction IN ('heart', 'like', 'fire', 'clap', 'wow')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS knock_live_reactions_rate_idx ON knock_live_reactions(session_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS knock_live_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  reporter_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  comment_id uuid REFERENCES knock_live_comments(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  resolution_note text,
  resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS knock_live_reports_once_session_idx ON knock_live_reports(session_id, reporter_user_id)
  WHERE comment_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS knock_live_reports_once_comment_idx ON knock_live_reports(session_id, reporter_user_id, comment_id)
  WHERE comment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS knock_live_reports_queue_idx ON knock_live_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS knock_live_moderation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  actor_kind text NOT NULL CHECK (actor_kind IN ('mobile', 'admin', 'system')),
  actor_user_id uuid,
  target_user_id uuid,
  comment_id uuid,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_live_moderation_session_history_idx ON knock_live_moderation_events(session_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS knock_live_webhook_events (
  event_id text PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
