export type HealthcareOffer = {
  id: string;
  providerId: string;
  categoryId: string;
  providerName: string;
  title: string;
  terms: string;
  badge: string | null;
  imageUrl: string | null;
  endsAt: string;
  /** Reserved for offers whose terms can be honored by the booking flow. */
  bookable?: boolean;
};

export type HealthcareOfferSearch = {
  categoryId?: string;
  scope?: 'doctors' | 'hospitals';
  search?: string;
  district?: string;
  locality?: string;
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
  sort?: 'near' | 'rating' | 'price';
};
