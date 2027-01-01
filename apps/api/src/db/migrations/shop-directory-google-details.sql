ALTER TABLE IF EXISTS shop_directory_entries
  ADD COLUMN IF NOT EXISTS google_place_id text,
  ADD COLUMN IF NOT EXISTS google_details jsonb,
  ADD COLUMN IF NOT EXISTS google_lookup_key text,
  ADD COLUMN IF NOT EXISTS google_recheck_key text;
