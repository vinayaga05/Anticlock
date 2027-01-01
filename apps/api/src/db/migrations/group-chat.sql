CREATE TABLE IF NOT EXISTS group_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_profile_id uuid NOT NULL,
  creator_profile_type text NOT NULL,
  request_id uuid NOT NULL,
  first_message_id uuid,
  latest_message_id uuid,
  last_sequence integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active',
  name text,
  photo_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT group_conversations_create_key UNIQUE (creator_profile_id, creator_profile_type, request_id),
  CONSTRAINT group_conversations_status_check CHECK (status IN ('active', 'archived'))
);

CREATE TABLE IF NOT EXISTS group_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  profile_type text NOT NULL,
  profile jsonb NOT NULL,
  role text NOT NULL DEFAULT 'member',
  join_sequence integer NOT NULL,
  leave_sequence integer,
  read_sequence integer NOT NULL,
  muted boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  CONSTRAINT group_memberships_role_check CHECK (role IN ('admin', 'member')),
  CONSTRAINT group_memberships_sequence_check CHECK (
    join_sequence > 0 AND read_sequence >= join_sequence - 1 AND (
      (left_at IS NULL AND leave_sequence IS NULL) OR
      (left_at IS NOT NULL AND leave_sequence IS NOT NULL AND leave_sequence >= read_sequence)
    )
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS group_memberships_active_profile ON group_memberships (group_id, profile_type, profile_id) WHERE left_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS group_memberships_active_account ON group_memberships (group_id, user_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS group_memberships_inbox ON group_memberships (profile_type, profile_id, group_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS group_memberships_group_join_idx ON group_memberships (group_id, join_sequence);

CREATE TABLE IF NOT EXISTS group_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  profile_type text NOT NULL,
  profile jsonb NOT NULL,
  inviter jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT group_invitations_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'canceled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS group_invitations_pending_profile ON group_invitations (group_id, profile_type, profile_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS group_invitations_pending_account ON group_invitations (group_id, user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS group_invitations_inbox ON group_invitations (profile_type, profile_id, group_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS group_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,
  sequence integer NOT NULL,
  sender_user_id uuid NOT NULL,
  sender_profile_id uuid NOT NULL,
  sender_profile_type text NOT NULL,
  sender_profile jsonb NOT NULL,
  client_message_id uuid,
  kind text NOT NULL,
  text text NOT NULL,
  reply_to_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT group_messages_sequence_key UNIQUE (group_id, sequence),
  CONSTRAINT group_messages_client_key UNIQUE (group_id, sender_profile_type, sender_profile_id, client_message_id),
  CONSTRAINT group_messages_sequence_check CHECK (sequence > 0),
  CONSTRAINT group_messages_kind_check CHECK (kind IN ('message', 'system'))
);

CREATE TABLE IF NOT EXISTS group_read_advances (
  membership_id uuid NOT NULL REFERENCES group_memberships(id) ON DELETE CASCADE,
  after_sequence integer NOT NULL,
  through_sequence integer NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (membership_id, through_sequence),
  CONSTRAINT group_read_advances_sequence_check CHECK (through_sequence > after_sequence)
);

CREATE TABLE IF NOT EXISTS group_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid REFERENCES group_conversations(id) ON DELETE CASCADE,
  message_id uuid REFERENCES group_messages(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL,
  owner_profile_id uuid NOT NULL,
  owner_profile_type text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  mime_type text NOT NULL,
  size integer NOT NULL,
  bytes bytea NOT NULL,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT group_attachments_size_check CHECK (size > 0 AND size <= 12582912)
);
CREATE INDEX IF NOT EXISTS group_attachments_message_idx ON group_attachments (message_id);
CREATE INDEX IF NOT EXISTS group_attachments_staged_idx ON group_attachments (owner_user_id, created_at) WHERE group_id IS NULL;
CREATE INDEX IF NOT EXISTS group_attachments_expiry_idx ON group_attachments (created_at) WHERE group_id IS NULL;

ALTER TABLE direct_message_reports ADD COLUMN IF NOT EXISTS conversation_type text NOT NULL DEFAULT 'direct';
ALTER TABLE direct_message_reports ALTER COLUMN reported_profile_id DROP NOT NULL;
ALTER TABLE direct_message_reports ALTER COLUMN reported_profile_type DROP NOT NULL;
