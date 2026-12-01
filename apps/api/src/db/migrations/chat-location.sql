CREATE TABLE IF NOT EXISTS chat_live_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  sender_profile jsonb NOT NULL,
  scope jsonb NOT NULL,
  scope_type text CHECK (scope_type IN ('direct', 'group')),
  conversation_id text,
  message_id text,
  duration_minutes integer NOT NULL CHECK (duration_minutes IN (15, 60, 480)),
  audience jsonb,
  sender_membership_id uuid,
  expires_at timestamptz NOT NULL,
  started_at timestamptz,
  ended_at timestamptz,
  point jsonb,
  updated_at timestamptz,
  writer_hash text,
  writer_session_id uuid
);
CREATE INDEX IF NOT EXISTS chat_live_locations_expiry_idx ON chat_live_locations (expires_at);
CREATE INDEX IF NOT EXISTS chat_live_locations_conversation_idx ON chat_live_locations (scope_type, conversation_id);
CREATE INDEX IF NOT EXISTS chat_live_locations_sender_idx ON chat_live_locations (sender_user_id);
