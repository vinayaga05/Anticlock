import type { PilotServiceDetails } from '@anticlock/contracts';

export type ServiceTreeId =
  | 'entertainment'
  | 'health'
  | 'fitness'
  | 'sports'
  | 'wellness'
  | 'tours_events'
  | 'beauty_spa'
  | 'course_training'
  | 'home_services'
  | 'ecommerce'
  | 'local_services'
  | 'rooms_restaurant';

export type ServiceActionType =
  | 'appointment'
  | 'class_booking'
  | 'membership'
  | 'event_booking'
  | 'home_service'
  | 'course_enrollment'
  | 'product_purchase'
  | 'property_enquiry'
  | 'transport_booking'
  | 'service_request';

export type ServiceFeature =
  | 'provider_search'
  | 'specialization'
  | 'availability'
  | 'appointment'
  | 'reviews'
  | 'membership'
  | 'classes'
  | 'timetable'
  | 'itinerary'
  | 'participants'
  | 'curriculum'
  | 'enrollment'
  | 'job_description'
  | 'attachments'
  | 'address'
  | 'cart'
  | 'enquiry'
  | 'gallery';

export type ServiceTree = {
  id: ServiceTreeId;
  name: string;
  description: string;
  icon: string;
  imageUrl?: string | null;
  serviceCount: number;
  accent: string;
};

export type ServiceCategory = {
  id: string;
  treeId: ServiceTreeId;
  /** Only Health currently uses this optional second-level specialty relationship. */
  parentId?: string;
  hiddenFromBrowse?: boolean;
  order: number;
  name: string;
  description: string;
  icon: string;
  imageUrl?: string | null;
  actionType: ServiceActionType;
  features: ServiceFeature[];
  legacyRoute?:
    | 'Doctors'
    | 'DiagnosticsHub'
    | 'PhysioHub'
    | 'FitnessFeed'
    | 'LabList'
    | 'Shop';
};

export type MarketplaceLocation = {
  city: string;
  area: string;
  distanceKm?: number;
  latitude?: number;
  longitude?: number;
  pincode?: string;
};

export type MarketplaceProvider = {
  id: string;
  name: string;
  type: string;
  categoryIds: string[];
  matchedCategoryId?: string;
  serviceDetails?: PilotServiceDetails;
  actionType: ServiceActionType;
  imageUrl: string;
  introVideoUrl?: string;
  fallbackImageUrl?: string;
  openingTime?: string | null;
  closingTime?: string | null;
  workingDays?: string[];
  temporarilyUnavailable?: boolean;
  searchMetadataAvailable?: boolean;
  rating: number;
  reviewCount: number;
  location: MarketplaceLocation;
  priceFrom?: number;
  verified: boolean;
  reviewStatus?: 'pending_review' | 'approved';
  subtitle?: string;
  tags?: string[];
  about?: string;
  modes?: Array<'online' | 'center' | 'home'>;
};

export type MarketplaceEvent = {
  id: string;
  categoryId: string;
  title: string;
  organizer: string;
  destination: string;
  duration: string;
  dateLabel: string;
  price: number;
  slotsLeft: number;
  imageUrl: string;
  itinerary: string[];
  meetingPoint: string;
};

export type MarketplaceCourse = {
  id: string;
  categoryId: string;
  title: string;
  instructor: string;
  level: string;
  duration: string;
  mode: 'online' | 'offline' | 'hybrid';
  price: number;
  imageUrl: string;
  curriculum: string[];
  enrolled?: boolean;
  progress?: number;
};

export type MarketplaceProduct = {
  id: string;
  categoryId: string;
  name: string;
  price: number;
  imageUrl: string;
  seller: string;
  rating: number;
  description: string;
  isProperty?: boolean;
};

export type BookingStatus =
  | 'upcoming'
  | 'completed'
  | 'cancelled'
  | 'confirmed';

export type UniversalBooking = {
  id: string;
  type: ServiceActionType;
  categoryId: string;
  providerId?: string;
  title: string;
  subtitle?: string;
  date?: string;
  time?: string;
  place?: string;
  status: BookingStatus;
  price?: number;
};

export type ServiceRequestStatus =
  | 'requested'
  | 'searching'
  | 'assigned'
  | 'confirmed'
  | 'on_the_way'
  | 'started'
  | 'completed'
  | 'rated';

export type ServiceRequest = {
  id: string;
  categoryId: string;
  title: string;
  description: string;
  address: string;
  when: string;
  status: ServiceRequestStatus;
  providerName?: string;
  priceEstimate?: number;
};

export type CtaConfig = {
  label: string;
  icon: string;
  imageUrl?: string | null;
  action:
    | 'schedule'
    | 'request'
    | 'enroll'
    | 'cart'
    | 'enquiry'
    | 'membership'
    | 'event_book';
};
