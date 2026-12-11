ALTER TABLE providers ADD COLUMN IF NOT EXISTS listing_review_status text NOT NULL DEFAULT 'approved'
  CHECK (listing_review_status IN ('pending_review', 'approved'));

ALTER TABLE business_publication_fee DROP CONSTRAINT IF EXISTS business_publication_fee_amount_paise_check;
ALTER TABLE business_publication_fee ADD CONSTRAINT business_publication_fee_amount_paise_check
  CHECK (amount_paise = 0 OR amount_paise >= 100);

ALTER TABLE provider_applications
  ADD COLUMN IF NOT EXISTS referrer_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submission_source text NOT NULL DEFAULT 'direct' CHECK (submission_source IN ('direct', 'influencer')),
  ADD COLUMN IF NOT EXISTS intended_owner_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_invite_state text CHECK (owner_invite_state IN ('pending', 'accepted', 'declined', 'revoked')),
  ADD COLUMN IF NOT EXISTS owner_invite_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS referral_version integer NOT NULL DEFAULT 1 CHECK (referral_version > 0),
  ADD COLUMN IF NOT EXISTS influencer_confirmed_version integer,
  ADD COLUMN IF NOT EXISTS publication_amount_paise integer CHECK (publication_amount_paise >= 0),
  ADD COLUMN IF NOT EXISTS publication_payment_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS publication_visibility text NOT NULL DEFAULT 'private' CHECK (publication_visibility IN ('private', 'public'));

UPDATE provider_applications a SET publication_visibility = 'public'
  FROM providers p WHERE p.id = a.provider_id AND p.status = 'active' AND a.status = 'approved'
  AND a.publication_amount_paise IS NULL;

CREATE INDEX IF NOT EXISTS provider_applications_referrer_idx ON provider_applications(referrer_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS provider_applications_intended_owner_idx ON provider_applications(intended_owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS business_referral_earnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL UNIQUE,
  business_name text NOT NULL,
  influencer_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  approval_id uuid NOT NULL REFERENCES audit_logs(id),
  amount_paise integer NOT NULL CHECK (amount_paise = 25000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS business_referral_earnings_influencer_idx ON business_referral_earnings(influencer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS business_referral_earning_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  earning_id uuid NOT NULL REFERENCES business_referral_earnings(id),
  kind text NOT NULL CHECK (kind IN ('payout','reversal')),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  reference text UNIQUE,
  reason text,
  audit_id uuid NOT NULL REFERENCES audit_logs(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (earning_id, kind),
  CHECK ((kind = 'payout' AND reference IS NOT NULL) OR (kind = 'reversal' AND reason IS NOT NULL))
);
