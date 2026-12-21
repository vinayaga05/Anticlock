CREATE TABLE IF NOT EXISTS firebase_analytics_attribution (
  source_kind text NOT NULL CHECK (source_kind IN ('checkout', 'business_application')),
  source_id uuid NOT NULL,
  customer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  firebase_app_id text NOT NULL,
  app_instance_id text NOT NULL,
  session_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_kind, source_id)
);
CREATE INDEX IF NOT EXISTS firebase_analytics_attribution_installation_idx
  ON firebase_analytics_attribution (customer_id, firebase_app_id, app_instance_id);
CREATE INDEX IF NOT EXISTS firebase_analytics_attribution_retention_idx
  ON firebase_analytics_attribution (created_at);

CREATE TABLE IF NOT EXISTS firebase_analytics_revocations (
  installation_key text PRIMARY KEY,
  revoked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS firebase_analytics_revocations_retention_idx
  ON firebase_analytics_revocations (revoked_at);

CREATE TABLE IF NOT EXISTS firebase_analytics_outbox (
  event_name text NOT NULL CHECK (event_name IN ('purchase', 'refund', 'referral_qualified', 'business_approved')),
  event_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('checkout', 'business_application')),
  source_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'validated', 'discarded')),
  failures integer NOT NULL DEFAULT 0,
  PRIMARY KEY (event_name, event_id)
);
CREATE INDEX IF NOT EXISTS firebase_analytics_outbox_work_idx
  ON firebase_analytics_outbox (next_check_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS razorpay_attempts_analytics_capture_idx ON razorpay_attempts (captured_at)
  WHERE disposition = 'fulfilled';
CREATE INDEX IF NOT EXISTS razorpay_refunds_analytics_processed_idx ON razorpay_refunds (updated_at)
  WHERE status = 'processed';
CREATE INDEX IF NOT EXISTS referral_audit_analytics_reward_idx ON knock_referral_audit (created_at)
  WHERE type = 'reward_issued';
CREATE INDEX IF NOT EXISTS audit_logs_analytics_approval_idx ON audit_logs (created_at)
  WHERE action = 'provider_application.approve' AND entity_type = 'provider_application';
