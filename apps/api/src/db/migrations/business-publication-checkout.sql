ALTER TABLE razorpay_checkouts DROP CONSTRAINT IF EXISTS razorpay_checkouts_kind_check;
ALTER TABLE razorpay_checkouts ADD CONSTRAINT razorpay_checkouts_kind_check
  CHECK (kind IN ('booking', 'shop', 'business_publication'));
-- A publication can be retried after an expired checkout; the active-purchase index still prevents two active payments.
ALTER TABLE razorpay_checkouts DROP CONSTRAINT IF EXISTS razorpay_checkouts_purchase_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS razorpay_nonpublication_purchase_uq
  ON razorpay_checkouts (purchase_id) WHERE kind IN ('booking', 'shop');
CREATE INDEX IF NOT EXISTS razorpay_business_publication_idx
  ON razorpay_checkouts (purchase_id, created_at DESC) WHERE kind = 'business_publication';
