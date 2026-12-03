CREATE TABLE IF NOT EXISTS group_message_reactions (
  message_id uuid NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE,
  profile_type text NOT NULL,
  profile_id uuid NOT NULL,
  reaction text NOT NULL,
  CONSTRAINT group_message_reactions_key PRIMARY KEY (message_id, profile_type, profile_id),
  CONSTRAINT group_message_reactions_profile_check CHECK (profile_type IN ('personal', 'business'))
);

ALTER TABLE group_message_reactions
  DROP CONSTRAINT IF EXISTS group_message_reactions_type_check,
  ADD CONSTRAINT group_message_reactions_type_check CHECK (
    reaction IN ('like', 'love', 'laugh', 'wow', 'sad', 'thanks')
    OR reaction ~ '^U[+][A-F0-9]{4,6}(-U[+][A-F0-9]{4,6}){0,15}$'
  );
