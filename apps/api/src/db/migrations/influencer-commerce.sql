CREATE TABLE IF NOT EXISTS influencer_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  promotion_id uuid NOT NULL REFERENCES influencer_promotions(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('shared_link', 'shop_button')),
  buyer_id uuid REFERENCES mobile_users(id) ON DELETE CASCADE,
  clicked_at timestamptz NOT NULL DEFAULT now(),
  ordinal bigint GENERATED ALWAYS AS IDENTITY,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS influencer_referrals_buyer_product_idx
  ON influencer_referrals (buyer_id, product_id, clicked_at DESC, ordinal DESC);
CREATE INDEX IF NOT EXISTS influencer_referrals_promotion_click_idx
  ON influencer_referrals (promotion_id, clicked_at);

CREATE TABLE IF NOT EXISTS shop_checkout_requests (
  buyer_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  PRIMARY KEY (buyer_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS influencer_order_attributions (
  order_id uuid NOT NULL,
  item_index integer NOT NULL CHECK (item_index >= 0),
  order_number text NOT NULL,
  product_id uuid NOT NULL,
  referral_id uuid NOT NULL,
  promotion_id uuid NOT NULL,
  clip_id uuid NOT NULL,
  influencer_id uuid NOT NULL,
  seller_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('shared_link', 'shop_button')),
  commission_rate_bps integer NOT NULL CHECK (commission_rate_bps BETWEEN 1 AND 10000),
  eligible_amount integer NOT NULL CHECK (eligible_amount > 0),
  return_window_days integer NOT NULL CHECK (return_window_days >= 0),
  clicked_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (order_id, item_index)
);

CREATE INDEX IF NOT EXISTS influencer_order_attributions_influencer_idx
  ON influencer_order_attributions (influencer_id, created_at);
CREATE INDEX IF NOT EXISTS influencer_order_attributions_seller_idx
  ON influencer_order_attributions (seller_id, created_at);
CREATE INDEX IF NOT EXISTS influencer_order_attributions_number_idx
  ON influencer_order_attributions (order_number);
CREATE INDEX IF NOT EXISTS influencer_order_attributions_referral_idx
  ON influencer_order_attributions (referral_id);

CREATE TABLE IF NOT EXISTS influencer_shop_events (
  event_id text PRIMARY KEY,
  order_id uuid NOT NULL,
  kind text NOT NULL,
  reference text NOT NULL,
  item_index integer NOT NULL DEFAULT -1,
  actor_id uuid,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, kind, item_index, reference)
);

CREATE INDEX IF NOT EXISTS influencer_shop_events_order_idx
  ON influencer_shop_events (order_id, created_at);

CREATE TABLE IF NOT EXISTS influencer_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  item_index integer NOT NULL,
  gross_amount integer NOT NULL CHECK (gross_amount >= 0),
  amount integer NOT NULL CHECK (amount >= 0),
  held_amount integer NOT NULL DEFAULT 0 CHECK (held_amount >= 0),
  refunded_eligible_amount integer NOT NULL DEFAULT 0 CHECK (refunded_eligible_amount >= 0),
  available_at timestamptz,
  adjusted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, item_index),
  FOREIGN KEY (order_id, item_index) REFERENCES influencer_order_attributions (order_id, item_index)
);

CREATE TABLE IF NOT EXISTS influencer_payout_accounts (
  influencer_id uuid PRIMARY KEY REFERENCES influencer_profiles(id) ON DELETE CASCADE,
  provider_account_reference text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending_verification', 'ready')),
  verification_reason text,
  verified_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS influencer_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  influencer_id uuid NOT NULL,
  provider_account_reference text NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL CHECK (status IN ('scheduled', 'processing', 'paid', 'failed')),
  scheduled_at timestamptz NOT NULL,
  provider_reference text UNIQUE,
  paid_at timestamptz,
  failure_reason text,
  retry_of uuid UNIQUE REFERENCES influencer_payouts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS influencer_payouts_influencer_idx
  ON influencer_payouts (influencer_id, scheduled_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS influencer_payouts_cycle_idx
  ON influencer_payouts (influencer_id, scheduled_at) WHERE retry_of IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS influencer_payouts_open_idx
  ON influencer_payouts (influencer_id) WHERE status IN ('scheduled', 'processing');

ALTER TABLE influencer_payouts
  ADD COLUMN IF NOT EXISTS execution_mode text NOT NULL DEFAULT 'manual'
    CHECK (execution_mode IN ('manual', 'sandbox', 'provider')),
  ADD COLUMN IF NOT EXISTS dispatch_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dispatch_provider_key text,
  ADD COLUMN IF NOT EXISTS last_dispatch_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_dispatch_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_dispatch_error text;

CREATE INDEX IF NOT EXISTS influencer_payouts_dispatch_idx
  ON influencer_payouts (execution_mode, next_dispatch_at, created_at)
  WHERE execution_mode <> 'manual' AND status IN ('scheduled', 'processing');

CREATE TABLE IF NOT EXISTS influencer_payout_items (
  payout_id uuid NOT NULL REFERENCES influencer_payouts(id),
  commission_id uuid NOT NULL REFERENCES influencer_commissions(id),
  amount integer NOT NULL CHECK (amount <> 0),
  PRIMARY KEY (payout_id, commission_id)
);

CREATE INDEX IF NOT EXISTS influencer_payout_items_commission_idx
  ON influencer_payout_items (commission_id);

CREATE TABLE IF NOT EXISTS influencer_payout_events (
  event_id text PRIMARY KEY,
  payout_id uuid NOT NULL REFERENCES influencer_payouts(id),
  kind text NOT NULL,
  actor_id uuid,
  payload jsonb NOT NULL,
  result_payout_id uuid REFERENCES influencer_payouts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS influencer_earning_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  commission_id uuid NOT NULL REFERENCES influencer_commissions(id),
  payout_id uuid REFERENCES influencer_payouts(id),
  kind text NOT NULL CHECK (kind IN ('credit', 'adjustment', 'seller_funding', 'payout')),
  amount integer NOT NULL,
  reason text,
  event_key text NOT NULL,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (commission_id, event_key)
);

CREATE INDEX IF NOT EXISTS influencer_earning_ledger_commission_idx
  ON influencer_earning_ledger (commission_id, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS influencer_shop_payment_reference_idx
  ON influencer_shop_events (reference) WHERE kind = 'payment_captured';

CREATE TABLE IF NOT EXISTS influencer_seller_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  seller_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency = 'INR'),
  reference text NOT NULL UNIQUE,
  event_id text NOT NULL UNIQUE,
  actor_id uuid,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS influencer_seller_settlements_order_idx
  ON influencer_seller_settlements (order_id, created_at, id);

CREATE TABLE IF NOT EXISTS influencer_seller_settlement_items (
  settlement_id uuid NOT NULL REFERENCES influencer_seller_settlements(id),
  item_index integer NOT NULL CHECK (item_index >= 0),
  commission_id uuid NOT NULL REFERENCES influencer_commissions(id),
  seller_net_amount integer NOT NULL,
  commission_amount integer NOT NULL,
  PRIMARY KEY (settlement_id, item_index),
  CHECK (seller_net_amount <> 0 OR commission_amount <> 0)
);

CREATE INDEX IF NOT EXISTS influencer_seller_settlement_items_commission_idx
  ON influencer_seller_settlement_items (commission_id);
