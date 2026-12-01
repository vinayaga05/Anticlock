ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS supports_group_chat boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS notifications_group_push_queue_idx ON notifications (created_at)
  WHERE data->>'kind' = 'group_message' AND push_delivery->>'status' IN ('queued', 'sending');
