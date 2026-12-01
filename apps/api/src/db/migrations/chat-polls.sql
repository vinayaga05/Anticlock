CREATE TABLE IF NOT EXISTS chat_poll_votes (
  conversation_type text NOT NULL CHECK (conversation_type IN ('direct', 'group')),
  conversation_id text NOT NULL,
  message_id uuid NOT NULL,
  voter_profile_type text NOT NULL CHECK (voter_profile_type IN ('personal', 'business')),
  voter_profile_id uuid NOT NULL,
  choices integer[] NOT NULL CHECK (cardinality(choices) BETWEEN 1 AND 10),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_type, conversation_id, message_id, voter_profile_type, voter_profile_id)
);
