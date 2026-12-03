CREATE TABLE IF NOT EXISTS knock_referral_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  paused boolean NOT NULL DEFAULT true,
  referrer_reward_paise integer NOT NULL CHECK (referrer_reward_paise > 0),
  new_user_reward_paise integer NOT NULL CHECK (new_user_reward_paise > 0),
  qualification_days integer NOT NULL CHECK (qualification_days > 0),
  credit_expiry_days integer NOT NULL CHECK (credit_expiry_days > 0),
  minimum_paid_paise integer NOT NULL CHECK (minimum_paid_paise > 0),
  eligible_category_ids text[] NOT NULL CHECK (cardinality(eligible_category_ids) > 0),
  refund_hold_hours integer NOT NULL CHECK (refund_hold_hours >= 0),
  per_user_cap integer NOT NULL CHECK (per_user_cap > 0),
  budget_paise integer NOT NULL CHECK (budget_paise >= 0),
  reserved_paise integer NOT NULL DEFAULT 0 CHECK (reserved_paise >= 0),
  issued_paise integer NOT NULL DEFAULT 0 CHECK (issued_paise >= 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK (reserved_paise::bigint + issued_paise <= budget_paise)
);

CREATE TABLE IF NOT EXISTS knock_referral_codes (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{5,16}$'),
  campaign_id uuid NOT NULL REFERENCES knock_referral_campaigns(id),
  owner_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, owner_id)
);

CREATE TABLE IF NOT EXISTS knock_referral_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES knock_referral_campaigns(id),
  code text NOT NULL REFERENCES knock_referral_codes(code),
  referrer_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  new_user_id uuid UNIQUE REFERENCES mobile_users(id) ON DELETE SET NULL,
  terms jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('waiting_for_booking', 'processing', 'rewarded', 'expired', 'ineligible')),
  reason text,
  booking_id uuid UNIQUE,
  qualifies_by timestamptz NOT NULL,
  available_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (referrer_id IS DISTINCT FROM new_user_id OR referrer_id IS NULL)
);
CREATE INDEX IF NOT EXISTS knock_referral_claim_referrer_idx ON knock_referral_claims(referrer_id, campaign_id);
CREATE INDEX IF NOT EXISTS knock_referral_claim_expiry_idx ON knock_referral_claims(qualifies_by) WHERE status = 'waiting_for_booking';
CREATE INDEX IF NOT EXISTS knock_referral_claim_hold_idx ON knock_referral_claims(available_at) WHERE status = 'processing';

CREATE TABLE IF NOT EXISTS knock_referral_booking_facts (
  booking_id uuid PRIMARY KEY,
  claim_id uuid NOT NULL REFERENCES knock_referral_claims(id),
  qualification_at timestamptz,
  net_paid_paise integer NOT NULL CHECK (net_paid_paise >= 0),
  max_paid_paise integer NOT NULL CHECK (max_paid_paise >= net_paid_paise),
  ever_qualified boolean NOT NULL,
  reason text
);
CREATE INDEX IF NOT EXISTS knock_referral_booking_candidate_idx
  ON knock_referral_booking_facts(claim_id, qualification_at) WHERE qualification_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS knock_credit_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES knock_referral_claims(id),
  beneficiary text NOT NULL CHECK (beneficiary IN ('referrer', 'new_user')),
  user_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  remaining_paise integer NOT NULL CHECK (remaining_paise BETWEEN 0 AND amount_paise),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  notification_sent_at timestamptz,
  UNIQUE (claim_id, beneficiary),
  UNIQUE (claim_id, user_id)
);
CREATE INDEX IF NOT EXISTS knock_credit_lot_wallet_idx ON knock_credit_lots(user_id, expires_at) WHERE remaining_paise > 0;
CREATE INDEX IF NOT EXISTS knock_credit_lot_notification_idx ON knock_credit_lots(issued_at) WHERE notification_sent_at IS NULL;

CREATE TABLE IF NOT EXISTS knock_credit_reservations (
  booking_id uuid PRIMARY KEY,
  user_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  booking_amount_paise integer NOT NULL CHECK (booking_amount_paise >= amount_paise),
  status text NOT NULL CHECK (status IN ('reserved', 'spent', 'released')),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_credit_reservation_expiry_idx ON knock_credit_reservations(expires_at) WHERE status = 'reserved';

CREATE TABLE IF NOT EXISTS knock_credit_allocations (
  reservation_booking_id uuid REFERENCES knock_credit_reservations(booking_id),
  lot_id uuid REFERENCES knock_credit_lots(id),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  restored_paise integer NOT NULL DEFAULT 0 CHECK (restored_paise BETWEEN 0 AND amount_paise),
  PRIMARY KEY (reservation_booking_id, lot_id)
);
CREATE INDEX IF NOT EXISTS knock_credit_allocation_lot_idx ON knock_credit_allocations(lot_id);

CREATE TABLE IF NOT EXISTS knock_credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id uuid NOT NULL REFERENCES knock_credit_lots(id),
  booking_id uuid,
  event_key text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('grant', 'redemption', 'expiration', 'adjustment', 'restoration')),
  amount_paise integer NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_credit_ledger_lot_idx ON knock_credit_ledger(lot_id, created_at DESC);

CREATE TABLE IF NOT EXISTS knock_referral_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES knock_referral_claims(id),
  actor_id uuid,
  type text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_referral_audit_claim_idx ON knock_referral_audit(claim_id, created_at DESC);

CREATE TABLE IF NOT EXISTS knock_referral_analytics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES knock_referral_campaigns(id),
  type text NOT NULL CHECK (type IN ('share', 'open')),
  channel text CHECK (channel IN ('whatsapp', 'contacts', 'more', 'copy_link', 'copy_code')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knock_referral_analytics_campaign_idx ON knock_referral_analytics(campaign_id, type);
