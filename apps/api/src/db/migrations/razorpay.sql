ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_hold_until timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_hold_until timestamptz;
ALTER TABLE products ADD COLUMN IF NOT EXISTS fulfillment_type text NOT NULL DEFAULT 'unclassified'
  CHECK (fulfillment_type IN ('unclassified', 'physical', 'digital'));

CREATE TABLE IF NOT EXISTS business_publication_fee (
  id text PRIMARY KEY CHECK (id = 'business_publication'),
  amount_paise integer NOT NULL CHECK (amount_paise BETWEEN 100 AND 2147483647),
  apple_product_id text,
  google_product_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO business_publication_fee (id, amount_paise) VALUES ('business_publication', 99900)
  ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS razorpay_checkouts (
  id uuid PRIMARY KEY,
  customer_id uuid NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test', 'live')),
  kind text NOT NULL CHECK (kind IN ('booking', 'shop')),
  purchase_id uuid NOT NULL UNIQUE,
  purchase_key text NOT NULL,
  receipt text NOT NULL UNIQUE CHECK (length(receipt) <= 40),
  order_id text,
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  subtotal_paise integer NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise integer NOT NULL CHECK (discount_paise >= 0),
  fees_paise integer NOT NULL CHECK (fees_paise >= 0),
  tax_paise integer NOT NULL CHECK (tax_paise >= 0),
  CHECK (amount_paise = subtotal_paise::bigint + fees_paise + tax_paise - discount_paise),
  status text NOT NULL CHECK (status IN ('creating','pending','expired','captured','free')),
  fulfillment text NOT NULL DEFAULT 'pending' CHECK (fulfillment IN ('pending','fulfilled','refund_review')),
  capture_id text,
  issue text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  next_check_at timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL DEFAULT 0,
  UNIQUE (environment, order_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS razorpay_active_purchase_uq
  ON razorpay_checkouts (customer_id, kind, purchase_key)
  WHERE status IN ('creating','pending');
CREATE INDEX IF NOT EXISTS razorpay_checkout_work_idx ON razorpay_checkouts (next_check_at);
CREATE INDEX IF NOT EXISTS razorpay_customer_history_idx ON razorpay_checkouts (customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS razorpay_checkout_keys (
  customer_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL,
  checkout_id uuid NOT NULL REFERENCES razorpay_checkouts(id),
  PRIMARY KEY (customer_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS razorpay_attempts (
  environment text NOT NULL,
  payment_id text NOT NULL,
  checkout_id uuid NOT NULL REFERENCES razorpay_checkouts(id),
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  status text NOT NULL,
  captured_at timestamptz,
  disposition text CHECK (disposition IN ('fulfilled','refund_review')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment, payment_id)
);
CREATE INDEX IF NOT EXISTS razorpay_attempts_checkout_idx ON razorpay_attempts (checkout_id);

CREATE TABLE IF NOT EXISTS razorpay_refunds (
  id uuid PRIMARY KEY,
  environment text NOT NULL,
  payment_id text NOT NULL,
  provider_id text,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  reason text NOT NULL,
  actor_id uuid,
  status text NOT NULL CHECK (status IN ('requested','pending','processed','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  next_check_at timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL DEFAULT 0,
  FOREIGN KEY (environment, payment_id) REFERENCES razorpay_attempts(environment, payment_id),
  UNIQUE (environment, provider_id)
);
CREATE INDEX IF NOT EXISTS razorpay_refunds_payment_idx ON razorpay_refunds (environment, payment_id);
CREATE INDEX IF NOT EXISTS razorpay_refunds_work_idx ON razorpay_refunds (next_check_at) WHERE status IN ('requested','pending');

CREATE TABLE IF NOT EXISTS razorpay_inbox (
  environment text NOT NULL,
  event_id text NOT NULL,
  event text NOT NULL,
  order_id text,
  payment_id text,
  refund_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL DEFAULT 0,
  PRIMARY KEY (environment, event_id)
);
CREATE INDEX IF NOT EXISTS razorpay_inbox_work_idx ON razorpay_inbox (next_check_at) WHERE processed_at IS NULL;

CREATE TABLE IF NOT EXISTS razorpay_receipt_outbox (
  checkout_id uuid PRIMARY KEY REFERENCES razorpay_checkouts(id),
  sent_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS razorpay_receipt_work_idx ON razorpay_receipt_outbox (next_check_at) WHERE sent_at IS NULL;
