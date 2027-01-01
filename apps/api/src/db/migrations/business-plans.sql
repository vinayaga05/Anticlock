ALTER TABLE provider_applications ADD COLUMN IF NOT EXISTS business_plan_id text
  CHECK (business_plan_id IN ('starter', 'professional', 'enterprise'));
ALTER TABLE razorpay_checkouts ADD COLUMN IF NOT EXISTS business_plan_id text
  CHECK (business_plan_id IS NULL OR (
    kind = 'business_publication' AND business_plan_id IN ('starter', 'professional', 'enterprise')
  ));
