-- One durable approval, with separate deliveries for its two audiences.
CREATE TABLE IF NOT EXISTS social_reply_jobs (
  id uuid PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES social_inbox_posts(id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES social_inbox_threads(id) ON DELETE CASCADE,
  comment_id uuid NOT NULL REFERENCES social_inbox_comments(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  session_id uuid REFERENCES mobile_auth_sessions(id) ON DELETE SET NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS social_reply_job_history ON social_reply_jobs(business_id,thread_id,comment_id,created_at DESC);

CREATE TABLE IF NOT EXISTS social_reply_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES social_reply_jobs(id) ON DELETE CASCADE,
  lane text NOT NULL CHECK (lane IN ('public','private')),
  state text NOT NULL CHECK (state IN ('queued','sending','sent','retrying','failed','needs_review','canceled')),
  intent_hash text NOT NULL,
  payload text,
  next_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  lease_until timestamptz,
  in_flight boolean NOT NULL DEFAULT false,
  attempts integer NOT NULL DEFAULT 0,
  remote_id text,
  stream_channel_id text,
  detail text,
  UNIQUE(job_id,lane)
);
CREATE INDEX IF NOT EXISTS social_reply_due ON social_reply_deliveries(next_at,id)
  WHERE state IN ('queued','retrying','sending');
CREATE INDEX IF NOT EXISTS social_reply_remote ON social_reply_deliveries(remote_id,job_id)
  WHERE lane='public' AND remote_id IS NOT NULL;

-- This budget is separate from Social Inbox polling.
CREATE TABLE IF NOT EXISTS social_reply_youtube_quota (
  day date PRIMARY KEY,
  used integer NOT NULL CHECK (used >= 0)
);

-- A comment thread ID can differ from its top-level comment ID.
ALTER TABLE social_inbox_comments ADD COLUMN IF NOT EXISTS provider_thread_id text;
