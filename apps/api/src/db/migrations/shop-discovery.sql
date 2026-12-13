CREATE INDEX IF NOT EXISTS providers_shop_city_idx
  ON providers (lower(nullif(btrim(public_profile #>> '{common,location,city}'), '')) text_pattern_ops)
  WHERE status = 'active' AND listing_review_status = 'approved' AND NOT is_private;

CREATE INDEX IF NOT EXISTS providers_shop_area_idx
  ON providers (lower(nullif(btrim(public_profile #>> '{common,location,area}'), '')) text_pattern_ops)
  WHERE status = 'active' AND listing_review_status = 'approved' AND NOT is_private;

CREATE INDEX IF NOT EXISTS providers_shop_search_idx
  ON providers USING GIN (to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(public_profile #>> '{common,profile,description}', '')))
  WHERE status = 'active' AND listing_review_status = 'approved' AND NOT is_private;

CREATE INDEX IF NOT EXISTS products_shop_search_idx
  ON products USING GIN (to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(description, '') || ' ' || coalesce((metadata->'tags')::text, '')))
  WHERE status = 'published' AND review_status = 'approved' AND requested_visibility = 'public';

CREATE INDEX IF NOT EXISTS products_shop_provider_created_idx
  ON products (author_provider_id, created_at DESC, id DESC)
  WHERE status = 'published' AND review_status = 'approved' AND requested_visibility = 'public';

CREATE INDEX IF NOT EXISTS products_shop_exact_title_idx
  ON products (lower(btrim(name)))
  WHERE status = 'published' AND review_status = 'approved' AND requested_visibility = 'public';

CREATE INDEX IF NOT EXISTS service_categories_shop_search_idx
  ON service_categories USING GIN (to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(description, '')))
  WHERE status = 'published';
