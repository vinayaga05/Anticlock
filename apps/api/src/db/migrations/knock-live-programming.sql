CREATE TABLE IF NOT EXISTS knock_live_schedules (
  id uuid PRIMARY KEY,
  host_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  host_profile_type text NOT NULL CHECK (host_profile_type IN ('personal', 'business')),
  host_profile_id uuid NOT NULL,
  title text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('public', 'followers')),
  starts_at timestamptz NOT NULL,
  timezone text NOT NULL,
  session_id uuid REFERENCES knock_live_sessions(id) ON DELETE SET NULL,
  preparing_at timestamptz,
  canceled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_live_schedule_upcoming_idx
  ON knock_live_schedules(starts_at, id) WHERE canceled_at IS NULL;
CREATE TABLE IF NOT EXISTS knock_live_schedule_reminders (
  schedule_id uuid NOT NULL REFERENCES knock_live_schedules(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  profile_type text NOT NULL CHECK (profile_type IN ('personal', 'business')),
  profile_id uuid NOT NULL,
  notified_at timestamptz,
  PRIMARY KEY(schedule_id, user_id)
);
CREATE INDEX IF NOT EXISTS knock_live_schedule_reminders_pending_idx
  ON knock_live_schedule_reminders(schedule_id, user_id) WHERE notified_at IS NULL;
CREATE TABLE IF NOT EXISTS knock_live_follower_fanout (
  session_id uuid PRIMARY KEY REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  after_follow_id uuid,
  complete boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS knock_live_push_queue_idx
  ON notifications(created_at) WHERE data->>'kind' IN ('live', 'live_scheduled')
    AND push_delivery->>'status' IN ('queued', 'sending');
CREATE TABLE IF NOT EXISTS knock_live_recordings (
  session_id uuid PRIMARY KEY REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('starting', 'recording', 'processing', 'ready', 'failed', 'discarded')),
  disposition text NOT NULL DEFAULT 'pending' CHECK (disposition IN ('pending', 'private', 'published')),
  storage_key text,
  provider_session_id text,
  provider_filename text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_live_recording_jobs_idx ON knock_live_recordings(next_attempt_at)
  WHERE status IN ('starting','recording','processing','discarded');
CREATE TABLE IF NOT EXISTS knock_live_guest_seats (
  session_id uuid NOT NULL REFERENCES knock_live_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('requested','invited','approved','active','removed')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS knock_live_one_guest_seat_idx ON knock_live_guest_seats(session_id)
  WHERE status IN ('invited','approved','active');
