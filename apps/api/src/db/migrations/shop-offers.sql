CREATE TABLE IF NOT EXISTS shop_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text NOT NULL,
  city text NOT NULL,
  area text,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  UNIQUE (id, provider_id)
);
ALTER TABLE shop_branches ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS shop_branches_provider_idx ON shop_branches(provider_id);
CREATE INDEX IF NOT EXISTS shop_branches_city_idx ON shop_branches(lower(city));
CREATE INDEX IF NOT EXISTS shop_branches_area_idx ON shop_branches(lower(area));

CREATE TABLE IF NOT EXISTS shop_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  product_id uuid REFERENCES products(id) ON DELETE CASCADE,
  title text NOT NULL,
  terms text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('online','in_store')),
  status text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','active','rejected','disabled')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  quantity integer,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (branch_id, provider_id) REFERENCES shop_branches(id, provider_id) ON DELETE CASCADE,
  CHECK ((kind = 'online' AND product_id IS NOT NULL AND quantity IS NULL)
      OR (kind = 'in_store' AND product_id IS NULL AND quantity IS NOT NULL AND quantity > 0))
);
CREATE INDEX IF NOT EXISTS shop_offers_provider_idx ON shop_offers(provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS shop_offers_active_idx ON shop_offers(ends_at, starts_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS shop_offer_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid NOT NULL REFERENCES shop_offers(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  code_digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz
);
CREATE INDEX IF NOT EXISTS shop_offer_claims_offer_idx ON shop_offer_claims(offer_id, expires_at);
CREATE INDEX IF NOT EXISTS shop_offer_claims_buyer_idx ON shop_offer_claims(offer_id, buyer_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS shop_offer_claims_redeemed_idx ON shop_offer_claims(offer_id, buyer_id)
  WHERE redeemed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS shop_offer_reports (
  offer_id uuid NOT NULL REFERENCES shop_offers(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  details text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (offer_id, reporter_id)
);

CREATE TABLE IF NOT EXISTS shop_storefront_views (
  provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  viewed_on date NOT NULL,
  from_search boolean NOT NULL DEFAULT false,
  PRIMARY KEY (provider_id, viewer_id, viewed_on)
);
