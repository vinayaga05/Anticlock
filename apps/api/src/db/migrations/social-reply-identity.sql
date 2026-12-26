-- Pseudonymous YouTube author keys are scoped to one business and connection.
ALTER TABLE social_inbox_comments ADD COLUMN IF NOT EXISTS author_fingerprint text;

CREATE TABLE IF NOT EXISTS social_reply_contact_invites (
  token_hash text PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  comment_id uuid NOT NULL REFERENCES social_inbox_comments(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS social_reply_contact_invite_expiry ON social_reply_contact_invites(expires_at);
CREATE INDEX IF NOT EXISTS social_reply_contact_invite_comment ON social_reply_contact_invites(comment_id);

CREATE TABLE IF NOT EXISTS social_reply_contact_oauth (
  state_hash text PRIMARY KEY,
  invite_hash text NOT NULL REFERENCES social_reply_contact_invites(token_hash) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES mobile_auth_sessions(id) ON DELETE CASCADE,
  author_fingerprint text NOT NULL,
  code_verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE (invite_hash, customer_id, session_id)
);
CREATE INDEX IF NOT EXISTS social_reply_contact_oauth_expiry ON social_reply_contact_oauth(expires_at);

CREATE TABLE IF NOT EXISTS social_reply_contact_proofs (
  invite_hash text NOT NULL REFERENCES social_reply_contact_invites(token_hash) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES mobile_auth_sessions(id) ON DELETE CASCADE,
  author_fingerprint text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (invite_hash, customer_id, session_id)
);
CREATE INDEX IF NOT EXISTS social_reply_contact_proof_expiry ON social_reply_contact_proofs(expires_at);

CREATE TABLE IF NOT EXISTS social_reply_contact_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  customer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  author_fingerprint text NOT NULL,
  verified_at timestamptz NOT NULL,
  consented_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (business_id, connection_id) REFERENCES social_studio_connections(business_id, id) ON DELETE CASCADE,
  UNIQUE (business_id, connection_id, author_fingerprint)
);
CREATE INDEX IF NOT EXISTS social_reply_contact_customer ON social_reply_contact_consents(customer_id);
CREATE INDEX IF NOT EXISTS social_reply_contact_consent_expiry ON social_reply_contact_consents(expires_at);
