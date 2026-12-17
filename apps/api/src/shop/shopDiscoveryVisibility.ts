import { sql } from 'drizzle-orm';
import { providers } from '../db/schema.js';
import { unblockedBusiness } from '../provider/businessProfileAccess.js';
import type { PublisherRef } from '../publishing/publisher.js';

/** Conditions apply to the providers table in the calling query. */
export function shopProviderVisibility(viewerId?: string, viewer?: PublisherRef) {
  const blocks = viewerId ? unblockedBusiness(
    sql`${providers.id}`,
    sql`${providers.mobileUserId}`,
    viewerId,
    viewer ?? { type: 'personal', id: viewerId },
  ) : sql`true`;

  return sql`${providers.status} = 'active'
    AND ${providers.businessType} = 'ECOMMERCE_SELLER'
    AND ${providers.listingReviewStatus} = 'approved'
    AND NOT ${providers.isPrivate}
    AND EXISTS (
      SELECT 1 FROM mobile_users shop_owner
      WHERE shop_owner.id = ${providers.mobileUserId} AND shop_owner.is_active
    )
    AND EXISTS (
      SELECT 1 FROM provider_applications shop_application
      WHERE shop_application.id = ${providers.sourceApplicationId}
        AND shop_application.mobile_user_id = ${providers.mobileUserId}
        AND shop_application.status = 'approved'
        AND shop_application.business_type = 'ECOMMERCE_SELLER'
        AND (shop_application.publication_visibility = 'public'
          OR (shop_application.submission_source = 'direct' AND shop_application.publication_amount_paise IS NULL))
    )
    AND (${blocks})`;
}

export const shopProviderCity = sql<string | null>`nullif(btrim(${providers.publicProfile} #>> '{common,location,city}'), '')`;
export const shopProviderArea = sql<string | null>`nullif(btrim(${providers.publicProfile} #>> '{common,location,area}'), '')`;
