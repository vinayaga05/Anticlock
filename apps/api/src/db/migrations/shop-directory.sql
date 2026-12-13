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
