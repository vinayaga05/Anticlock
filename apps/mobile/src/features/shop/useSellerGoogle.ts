import type { ShopGoogleDetails } from '@anticlock/contracts';
import {
  useProviderGooglePhoto,
  useProviderGoogleReviews,
} from '@/shared/api/marketplaceHooks';

// Registered sellers already have a public provider identity and privacy rules.
export function useSellerGoogle(
  id: string,
  enabled: boolean,
  hasPhoto: boolean,
): ShopGoogleDetails | undefined {
  const provider = enabled ? id : undefined;
  const { data: reviews } = useProviderGoogleReviews(provider);
  const { data: image } = useProviderGooglePhoto(
    provider,
    enabled && !hasPhoto,
  );
  const photo =
    image?.enabled && image.photoUri && !hasPhoto
      ? {
          src: image.photoUri,
          authorAttributions: image.authorAttributions,
          googleMapsUri: image.googleMapsUri,
        }
      : null;
  if (!photo && !reviews?.enabled) return;
  return {
    photo,
    googleMapsUri: reviews?.googleMapsUri ?? photo?.googleMapsUri ?? null,
    rating: reviews?.rating ?? null,
    userRatingCount:
      reviews?.rating != null || reviews?.userRatingCount
        ? reviews.userRatingCount
        : null,
  };
}
