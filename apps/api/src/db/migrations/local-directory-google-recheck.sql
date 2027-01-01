ALTER TABLE local_directory_listings
  ADD COLUMN IF NOT EXISTS google_recheck_key text;
