CREATE TABLE IF NOT EXISTS message_notification_reads (
  mobile_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  message_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mobile_user_id, channel_id, message_id)
);
