-- External objects are joined to a confirmed delivery and its active connection.
CREATE TABLE IF NOT EXISTS social_inbox_posts (
  id uuid PRIMARY KEY REFERENCES social_studio_targets(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('facebook','instagram','youtube')),
  account_id text NOT NULL,
  external_id text NOT NULL,
  cursor jsonb,
  due_at timestamptz NOT NULL DEFAULT now(),
  last_synced_at timestamptz,
  sync_status text NOT NULL DEFAULT 'pending',
  lease uuid,
  lease_until timestamptz,
  FOREIGN KEY (business_id,connection_id) REFERENCES social_studio_connections(business_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS social_inbox_post_due ON social_inbox_posts(provider,due_at);
CREATE INDEX IF NOT EXISTS social_inbox_post_connection ON social_inbox_posts(connection_id);

CREATE TABLE IF NOT EXISTS social_inbox_aliases (
  provider text NOT NULL,
  account_id text NOT NULL,
  object_id text NOT NULL,
  post_id uuid NOT NULL REFERENCES social_inbox_posts(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, account_id, object_id)
);
CREATE INDEX IF NOT EXISTS social_inbox_alias_post ON social_inbox_aliases(post_id);

CREATE TABLE IF NOT EXISTS social_inbox_meta_accounts (
  connection_id uuid PRIMARY KEY REFERENCES social_studio_connections(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  next_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz
);

-- Only normalized IDs and order metadata ever enter the queue.
CREATE TABLE IF NOT EXISTS social_inbox_events (
  id text PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('facebook','instagram')),
  account_id text NOT NULL,
  post_id text NOT NULL,
  comment_id text NOT NULL,
  parent_id text,
  kind text NOT NULL CHECK (kind IN ('upsert','delete')),
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  next_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '2 days',
  lease uuid,
  done boolean NOT NULL DEFAULT false,
  failures integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS social_inbox_event_due ON social_inbox_events(next_at) WHERE NOT done;
CREATE INDEX IF NOT EXISTS social_inbox_event_expiry ON social_inbox_events(expires_at);

CREATE TABLE IF NOT EXISTS social_inbox_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES social_inbox_posts(id) ON DELETE CASCADE,
  root_external_id text NOT NULL,
  revision bigint NOT NULL DEFAULT 0,
  activity_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id,root_external_id),
  UNIQUE (post_id,id)
);
CREATE INDEX IF NOT EXISTS social_inbox_threads_recent ON social_inbox_threads(post_id,activity_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS social_inbox_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  external_id text NOT NULL,
  parent_external_id text,
  author_name text NOT NULL,
  body text NOT NULL,
  posted_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  deleted boolean NOT NULL DEFAULT false,
  FOREIGN KEY (post_id,thread_id) REFERENCES social_inbox_threads(post_id,id) ON DELETE CASCADE,
  UNIQUE (post_id,external_id)
);
CREATE INDEX IF NOT EXISTS social_inbox_comments_time ON social_inbox_comments(thread_id,posted_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS social_inbox_comments_retention ON social_inbox_comments(observed_at);

CREATE TABLE IF NOT EXISTS social_inbox_reads (
  thread_id uuid NOT NULL REFERENCES social_inbox_threads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  revision bigint NOT NULL,
  PRIMARY KEY (thread_id,user_id)
);

-- The quota budget follows Pacific dates across all worker replicas.
CREATE TABLE IF NOT EXISTS social_inbox_quota (
  quota_day date PRIMARY KEY,
  used integer NOT NULL CHECK (used >= 0)
);

CREATE INDEX IF NOT EXISTS social_inbox_notifications_by_thread ON notifications ((data->>'threadId'))
  WHERE type='social_comment';
CREATE INDEX IF NOT EXISTS social_inbox_push_queue ON notifications(created_at)
  WHERE type='social_comment' AND read_at IS NULL AND push_delivery->>'status' IN ('queued','sending');

CREATE OR REPLACE FUNCTION social_inbox_remove_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications WHERE type='social_comment' AND data->>'threadId'=OLD.id::text;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER social_inbox_remove_notice AFTER DELETE ON social_inbox_threads
  FOR EACH ROW EXECUTE FUNCTION social_inbox_remove_notice();

CREATE TABLE IF NOT EXISTS social_inbox_assignments (
  post_id uuid PRIMARY KEY REFERENCES social_inbox_posts(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS social_inbox_assignments_business ON social_inbox_assignments(business_id, post_id);
