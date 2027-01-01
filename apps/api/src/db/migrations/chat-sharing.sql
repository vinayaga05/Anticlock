ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS payload jsonb;

CREATE TABLE IF NOT EXISTS direct_chat_shares (
  id uuid PRIMARY KEY,
  channel_id text NOT NULL,
  owner_user_id uuid NOT NULL,
  owner_profile_id uuid NOT NULL,
  owner_profile_type text NOT NULL,
  client_message_id uuid NOT NULL,
  text text NOT NULL,
  preview text NOT NULL,
  reply_to_id text,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CONSTRAINT direct_chat_shares_client_key UNIQUE (channel_id, owner_user_id, client_message_id)
);
CREATE INDEX IF NOT EXISTS direct_chat_shares_channel_idx ON direct_chat_shares(channel_id, created_at);

ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS direct_share_id uuid REFERENCES direct_chat_shares(id) ON DELETE CASCADE;
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS client_upload_id uuid;
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS object_key text;
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS thumbnail_key text;
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS duration_ms integer;
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS waveform integer[];
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS caption text;
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS upload_status text NOT NULL DEFAULT 'ready';
ALTER TABLE group_attachments ADD COLUMN IF NOT EXISTS expected_size integer;
ALTER TABLE group_attachments ALTER COLUMN bytes DROP NOT NULL;
ALTER TABLE group_attachments DROP CONSTRAINT IF EXISTS group_attachments_size_check;
ALTER TABLE group_attachments ADD CONSTRAINT group_attachments_size_check CHECK (size > 0 AND size <= 41943040);
CREATE UNIQUE INDEX IF NOT EXISTS chat_attachments_client_key ON group_attachments(owner_user_id, client_upload_id);
CREATE INDEX IF NOT EXISTS chat_attachments_direct_idx ON group_attachments(direct_share_id);
CREATE INDEX IF NOT EXISTS chat_attachments_staged_idx ON group_attachments(owner_user_id, created_at) WHERE group_id IS NULL AND direct_share_id IS NULL;
CREATE INDEX IF NOT EXISTS chat_attachments_expiry_idx ON group_attachments(created_at) WHERE group_id IS NULL AND direct_share_id IS NULL;
