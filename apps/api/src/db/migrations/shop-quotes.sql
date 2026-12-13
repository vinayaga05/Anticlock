CREATE TABLE IF NOT EXISTS shop_quote_enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  client_request_id uuid NOT NULL,
  request_hash text NOT NULL,
  category_id uuid NOT NULL REFERENCES product_categories(id) ON DELETE CASCADE,
  description text NOT NULL,
  locality text NOT NULL,
  budget_paise integer CHECK (budget_paise > 0),
  photo_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  selected_business_id uuid REFERENCES providers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (buyer_user_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS shop_quote_enquiries_buyer_created_idx
  ON shop_quote_enquiries (buyer_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS shop_quote_enquiries_created_idx
  ON shop_quote_enquiries (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS shop_quote_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id uuid NOT NULL REFERENCES shop_quote_enquiries(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES mobile_users(id) ON DELETE CASCADE,
  business_name text NOT NULL,
  reply_id uuid,
  reply_price_paise integer CHECK (reply_price_paise >= 100),
  reply_availability text CHECK (reply_availability IN ('in_stock', 'on_request', 'unavailable')),
  reply_fulfillment text CHECK (reply_fulfillment IN ('pickup', 'delivery')),
  reply_expires_at timestamptz,
  reply_product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  reply_first_at timestamptz,
  UNIQUE (enquiry_id, business_id)
);
ALTER TABLE shop_quote_recipients ADD COLUMN IF NOT EXISTS reply_first_at timestamptz;
CREATE INDEX IF NOT EXISTS shop_quote_recipients_merchant_idx
  ON shop_quote_recipients (business_id, owner_user_id, enquiry_id);

CREATE TABLE IF NOT EXISTS shop_quote_merchant_settings (
  business_id uuid PRIMARY KEY REFERENCES providers(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Keep the relationship available for verified captures arriving after a hold expires.
CREATE TABLE IF NOT EXISTS shop_quote_orders (
  order_id uuid PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES shop_quote_recipients(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shop_quote_orders_recipient_idx
  ON shop_quote_orders (recipient_id, created_at DESC);
