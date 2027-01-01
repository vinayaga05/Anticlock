ALTER TABLE local_directory_listings
  ADD COLUMN IF NOT EXISTS google_details jsonb,
  ADD COLUMN IF NOT EXISTS google_lookup_key text;

-- Retire the former local preview index. Existing values remain readable.
DROP INDEX IF EXISTS local_directory_google_expiry;
