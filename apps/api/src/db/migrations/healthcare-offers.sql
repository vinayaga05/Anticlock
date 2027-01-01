CREATE TABLE IF NOT EXISTS healthcare_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offering_id uuid NOT NULL REFERENCES provider_service_offerings(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 120),
  terms text NOT NULL CHECK (length(btrim(terms)) BETWEEN 3 AND 2000),
  badge text CHECK (length(btrim(badge)) BETWEEN 1 AND 32),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  published_by uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz,
  UNIQUE (offering_id, title, starts_at)
);

CREATE INDEX IF NOT EXISTS healthcare_offers_live_idx
  ON healthcare_offers (ends_at, starts_at, offering_id)
  WHERE disabled_at IS NULL;
