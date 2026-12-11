ALTER TABLE content_containers ADD COLUMN IF NOT EXISTS headline text;
ALTER TABLE content_posts ADD COLUMN IF NOT EXISTS headline text;
ALTER TABLE content_containers DROP CONSTRAINT IF EXISTS content_containers_format_check;
ALTER TABLE content_containers ADD CONSTRAINT content_containers_format_check CHECK (format IN ('flash', 'story', 'clip', 'news'));
ALTER TABLE content_posts DROP CONSTRAINT IF EXISTS content_posts_format_check;
ALTER TABLE content_posts ADD CONSTRAINT content_posts_format_check CHECK (format IN ('flash', 'story', 'clip', 'news'));
