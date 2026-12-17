-- Additive migration. Ambiguous legacy businesses deliberately remain unclassified.
ALTER TABLE provider_applications ADD COLUMN IF NOT EXISTS business_type text;
ALTER TABLE provider_applications ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE provider_applications ADD COLUMN IF NOT EXISTS shop_draft jsonb;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS business_type text;

-- An existing service selection is evidence for a service business only when
-- the linked public profile has no catalogue. Never infer seller status from a product.
UPDATE provider_applications a SET business_type = 'SERVICE_PROVIDER'
WHERE a.business_type IS NULL
  AND EXISTS (SELECT 1 FROM provider_application_services s WHERE s.application_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM providers b JOIN products p ON p.author_provider_id = b.id
                  WHERE b.source_application_id = a.id);
UPDATE providers b SET business_type = a.business_type
FROM provider_applications a
WHERE b.source_application_id = a.id AND b.business_type IS NULL AND a.business_type IS NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_applications_type_check') THEN
    ALTER TABLE provider_applications ADD CONSTRAINT business_applications_type_check
      CHECK (business_type IN ('SERVICE_PROVIDER', 'ECOMMERCE_SELLER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_profiles_type_check') THEN
    ALTER TABLE providers ADD CONSTRAINT business_profiles_type_check
      CHECK (business_type IN ('SERVICE_PROVIDER', 'ECOMMERCE_SELLER'));
  END IF;
END $$;

-- Persisted type is immutable once chosen. Conversions require a separate
-- explicit workflow; arbitrary PATCH payloads cannot convert an existing profile.
CREATE OR REPLACE FUNCTION enforce_business_type_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.business_type IS NOT NULL AND NEW.business_type IS DISTINCT FROM OLD.business_type THEN
    RAISE EXCEPTION 'Business type cannot be changed in place' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS business_application_type_lock ON provider_applications;
CREATE TRIGGER business_application_type_lock BEFORE UPDATE OF business_type ON provider_applications
  FOR EACH ROW EXECUTE FUNCTION enforce_business_type_lock();
DROP TRIGGER IF EXISTS business_profile_type_lock ON providers;
CREATE TRIGGER business_profile_type_lock BEFORE UPDATE OF business_type ON providers
  FOR EACH ROW EXECUTE FUNCTION enforce_business_type_lock();

CREATE OR REPLACE FUNCTION enforce_business_content_domain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expected text; business_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    business_id := NEW.author_provider_id; expected := 'ECOMMERCE_SELLER';
  ELSIF TG_TABLE_NAME = 'provider_service_offerings' THEN
    business_id := NEW.provider_id; expected := 'SERVICE_PROVIDER';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM provider_applications WHERE id = NEW.application_id AND business_type = 'SERVICE_PROVIDER') THEN
      RAISE EXCEPTION 'Only service applications can select services' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF business_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM providers WHERE id = business_id AND business_type = expected) THEN
    RAISE EXCEPTION 'Business content does not match its discovery domain' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS product_business_domain ON products;
CREATE TRIGGER product_business_domain BEFORE INSERT OR UPDATE OF author_provider_id ON products
  FOR EACH ROW EXECUTE FUNCTION enforce_business_content_domain();
DROP TRIGGER IF EXISTS service_business_domain ON provider_service_offerings;
CREATE TRIGGER service_business_domain BEFORE INSERT OR UPDATE OF provider_id ON provider_service_offerings
  FOR EACH ROW EXECUTE FUNCTION enforce_business_content_domain();
DROP TRIGGER IF EXISTS application_service_business_domain ON provider_application_services;
CREATE TRIGGER application_service_business_domain BEFORE INSERT OR UPDATE OF application_id ON provider_application_services
  FOR EACH ROW EXECUTE FUNCTION enforce_business_content_domain();

CREATE INDEX IF NOT EXISTS provider_applications_owner_type_status_idx
  ON provider_applications(mobile_user_id, business_type, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS providers_discovery_type_idx ON providers(business_type, status, listing_review_status);

CREATE OR REPLACE FUNCTION enforce_business_application_type() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_application_id IS NOT NULL AND NEW.business_type IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM provider_applications a WHERE a.id = NEW.source_application_id AND a.business_type = NEW.business_type
  ) THEN
    RAISE EXCEPTION 'Profile type must match its source application' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS business_profile_application_type ON providers;
CREATE TRIGGER business_profile_application_type BEFORE INSERT OR UPDATE OF business_type, source_application_id ON providers
  FOR EACH ROW EXECUTE FUNCTION enforce_business_application_type();
