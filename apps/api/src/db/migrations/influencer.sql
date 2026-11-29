CREATE TABLE IF NOT EXISTS influencer_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile_user_id uuid NOT NULL UNIQUE REFERENCES mobile_users(id) ON DELETE CASCADE,
  username text NOT NULL UNIQUE CHECK (
    username = lower(username) AND username ~ '^[a-z0-9._]{3,30}$'
    AND username ~ '[a-z0-9]' AND username !~ '^[.]|[.]$|[.][.]'
  ),
  display_name text NOT NULL,
  photo_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  bio text NOT NULL,
  categories jsonb NOT NULL,
  portfolio_media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS influencer_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_provider_id uuid NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  commission_bps integer NOT NULL CHECK (commission_bps BETWEEN 1 AND 10000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  requirements text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  state_reason text,
  paused_at timestamptz,
  paused_by_admin boolean NOT NULL DEFAULT false,
  expired_notice_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE influencer_offers ADD COLUMN IF NOT EXISTS paused_by_admin boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS influencer_offers_product ON influencer_offers (product_id);
CREATE INDEX IF NOT EXISTS influencer_offers_seller ON influencer_offers (seller_provider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS influencer_offers_ending ON influencer_offers (ends_at) WHERE expired_notice_at IS NULL;

CREATE TABLE IF NOT EXISTS influencer_collaborations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid NOT NULL REFERENCES influencer_offers(id) ON DELETE RESTRICT,
  influencer_profile_id uuid NOT NULL REFERENCES influencer_profiles(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('applied', 'invited', 'approved', 'declined')),
  reason text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (offer_id, influencer_profile_id)
);
CREATE INDEX IF NOT EXISTS influencer_collaborations_profile ON influencer_collaborations (influencer_profile_id, created_at DESC);

CREATE TABLE IF NOT EXISTS influencer_promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collaboration_id uuid NOT NULL UNIQUE REFERENCES influencer_collaborations(id) ON DELETE RESTRICT,
  clip_id uuid UNIQUE REFERENCES content_posts(id) ON DELETE SET NULL,
  media_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,
  caption text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'changes_requested', 'approved', 'published', 'removed')),
  reason text,
  published_at timestamptz,
  removed_at timestamptz,
  removed_by_owner boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE influencer_promotions ADD COLUMN IF NOT EXISTS removed_by_owner boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS influencer_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collaboration_id uuid NOT NULL UNIQUE REFERENCES influencer_collaborations(id) ON DELETE RESTRICT,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  communication integer NOT NULL CHECK (communication BETWEEN 1 AND 5),
  content_quality integer NOT NULL CHECK (content_quality BETWEEN 1 AND 5),
  reliability integer NOT NULL CHECK (reliability BETWEEN 1 AND 5),
  body text,
  hidden_at timestamptz,
  moderation_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS influencer_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collaboration_id uuid NOT NULL UNIQUE REFERENCES influencer_collaborations(id) ON DELETE RESTRICT,
  opened_by_mobile_user_id uuid REFERENCES mobile_users(id) ON DELETE SET NULL,
  reason text NOT NULL,
  outcome text CHECK (outcome IN ('seller_caused', 'influencer_at_fault', 'resolved')),
  resolution text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS influencer_collaboration_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collaboration_id uuid NOT NULL REFERENCES influencer_collaborations(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('seller', 'influencer')),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS influencer_collaboration_messages_order ON influencer_collaboration_messages (collaboration_id, created_at DESC, id DESC);

-- All three profile types arbitrate new claims with the same database lock.
-- Existing provider handles may be NULL and retain their stored representation.
CREATE OR REPLACE FUNCTION knock_business_username(profile jsonb) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(lower(ltrim(btrim(coalesce(
    nullif(btrim(profile #>> '{common,basic,handle}'), ''), profile ->> 'handle'
  )), '@')), '')
$$;

CREATE OR REPLACE FUNCTION knock_check_username_claim() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  requested text;
  previous text;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'mobile_users' THEN
      requested := new.handle;
      IF TG_OP = 'UPDATE' THEN previous := old.handle; END IF;
    WHEN 'influencer_profiles' THEN
      requested := new.username;
      IF TG_OP = 'UPDATE' THEN previous := old.username; END IF;
    WHEN 'providers' THEN
      requested := knock_business_username(new.public_profile);
      IF TG_OP = 'UPDATE' THEN previous := knock_business_username(old.public_profile); END IF;
  END CASE;
  IF requested IS NULL OR requested IS NOT DISTINCT FROM previous THEN
    RETURN new;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('knock-username:' || requested, 0));
  IF EXISTS (SELECT 1 FROM mobile_users WHERE lower(handle) = requested AND (TG_TABLE_NAME <> 'mobile_users' OR id <> new.id))
    OR EXISTS (SELECT 1 FROM influencer_profiles WHERE username = requested AND (TG_TABLE_NAME <> 'influencer_profiles' OR id <> new.id))
    OR EXISTS (SELECT 1 FROM providers WHERE knock_business_username(public_profile) = requested AND (TG_TABLE_NAME <> 'providers' OR id <> new.id)) THEN
    RAISE EXCEPTION 'This username is already taken' USING ERRCODE = '23505', CONSTRAINT = 'knock_profile_username_unique';
  END IF;
  RETURN new;
END;
$$;

CREATE INDEX IF NOT EXISTS knock_business_username_lookup ON providers (knock_business_username(public_profile))
WHERE knock_business_username(public_profile) IS NOT NULL;

DROP TRIGGER IF EXISTS knock_username_claim ON mobile_users;
CREATE TRIGGER knock_username_claim BEFORE INSERT OR UPDATE OF handle ON mobile_users
FOR EACH ROW EXECUTE FUNCTION knock_check_username_claim();
DROP TRIGGER IF EXISTS knock_username_claim ON influencer_profiles;
CREATE TRIGGER knock_username_claim BEFORE INSERT OR UPDATE OF username ON influencer_profiles
FOR EACH ROW EXECUTE FUNCTION knock_check_username_claim();
DROP TRIGGER IF EXISTS knock_username_claim ON providers;
CREATE TRIGGER knock_username_claim BEFORE INSERT OR UPDATE OF public_profile ON providers
FOR EACH ROW EXECUTE FUNCTION knock_check_username_claim();

DO $$
DECLARE
  old_author_constraint text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'content_posts' AND column_name = 'author_influencer_profile_id'
  ) THEN
    ALTER TABLE content_posts ADD COLUMN author_influencer_profile_id uuid REFERENCES influencer_profiles(id) ON DELETE CASCADE;
    SELECT conname INTO old_author_constraint FROM pg_constraint
    WHERE conrelid = 'content_posts'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%author_mobile_user_id%author_provider_id%';
    IF old_author_constraint IS NOT NULL THEN
      EXECUTE format('ALTER TABLE content_posts DROP CONSTRAINT %I', old_author_constraint);
    END IF;
    ALTER TABLE content_posts ADD CONSTRAINT content_posts_one_author
      CHECK (num_nonnulls(author_mobile_user_id, author_provider_id, author_influencer_profile_id) = 1);
    ALTER TABLE content_posts DROP COLUMN publisher_profile_id, DROP COLUMN publisher_profile_type;
    ALTER TABLE content_posts
      ADD COLUMN publisher_profile_id uuid GENERATED ALWAYS AS (COALESCE(author_influencer_profile_id, author_provider_id, author_mobile_user_id)) STORED,
      ADD COLUMN publisher_profile_type text GENERATED ALWAYS AS (
        CASE WHEN author_influencer_profile_id IS NOT NULL THEN 'influencer'
          WHEN author_provider_id IS NOT NULL THEN 'business' ELSE 'personal' END
      ) STORED;
    CREATE INDEX content_posts_publisher_status_published_idx
      ON content_posts (publisher_profile_id, status, published_at DESC);
  END IF;
END $$;
