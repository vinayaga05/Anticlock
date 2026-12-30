CREATE TABLE IF NOT EXISTS shop_directory_entries (
  source_id uuid PRIMARY KEY,
  name text NOT NULL,
  tamil_name text,
  category text NOT NULL,
  city text NOT NULL,
  address text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  hours jsonb NOT NULL DEFAULT '[]',
  source_url text NOT NULL,
  retrieved_at timestamptz NOT NULL,
  visible boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS shop_directory_city_idx ON shop_directory_entries (lower(city)) WHERE visible;

-- Independent of seller accounts and checkout inventory. A district does not imply a city.
ALTER TABLE shop_directory_entries
  ALTER COLUMN city DROP NOT NULL,
  ALTER COLUMN address DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS district text,
  ADD COLUMN IF NOT EXISTS source_name text NOT NULL DEFAULT 'TringoBiz',
  ADD COLUMN IF NOT EXISTS license text,
  ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS merchant_products jsonb NOT NULL DEFAULT '[]';
CREATE INDEX IF NOT EXISTS shop_directory_district_idx ON shop_directory_entries (lower(district)) WHERE visible;
CREATE INDEX IF NOT EXISTS shop_directory_category_idx ON shop_directory_entries (category) WHERE visible;
