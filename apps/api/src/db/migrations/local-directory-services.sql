ALTER TABLE local_directory_listings ADD COLUMN IF NOT EXISTS service_category_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE local_directory_listings ADD COLUMN IF NOT EXISTS details jsonb;
CREATE INDEX IF NOT EXISTS local_directory_service_categories
 ON local_directory_listings USING gin(service_category_ids) WHERE kind='business';
