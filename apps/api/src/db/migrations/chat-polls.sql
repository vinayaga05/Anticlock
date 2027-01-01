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

-- Store extensions separately so the original share and its send retry stay immutable.
CREATE TABLE IF NOT EXISTS chat_poll_added_options (
  conversation_type text NOT NULL CONSTRAINT chat_poll_added_options_conversation_type_check CHECK (conversation_type IN ('direct', 'group')),
  conversation_id text NOT NULL,
  message_id uuid NOT NULL,
  option_index integer NOT NULL CONSTRAINT chat_poll_added_options_index_check CHECK (option_index BETWEEN 2 AND 9),
  label text NOT NULL CONSTRAINT chat_poll_added_options_label_check CHECK (char_length(label) BETWEEN 1 AND 80 AND btrim(label) = label),
  PRIMARY KEY (conversation_type, conversation_id, message_id, option_index)
);
