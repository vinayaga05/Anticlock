import {
  matchesPilotServiceTerms,
  parsePilotServiceDetails,
  type BusinessService,
  type ServiceMode,
} from '@anticlock/contracts';
import { configuredServiceDuration } from './businessAvailability.js';

type Offering = {
  categoryId: string;
  pricingStartsAt: number | null;
  metadata: Record<string, unknown> | null;
};

export function hasPilotServiceDetails(metadata: Offering['metadata']) {
  return Object.hasOwn(metadata ?? {}, 'serviceDetails');
}

/** Read only customer-facing fields, with the same terms used to accept a booking. */
export function serviceOfferingView(offering: Offering, legacyModes: ServiceMode[]) {
  const { metadata = {}, categoryId } = offering;
  const rawModes = metadata?.modes;
  const typed = hasPilotServiceDetails(metadata);
  const normalizeMode = (mode: unknown) => !typed && typeof mode === 'string' ? mode.trim() : mode;
  const explicitModes = Array.isArray(rawModes)
    ? [...new Set(rawModes.map(normalizeMode).filter((mode): mode is ServiceMode => mode === 'center' || mode === 'home' || mode === 'online'))]
    : null;
  const modes = explicitModes ?? (typed ? [] : legacyModes);
  const durationMinutes = configuredServiceDuration(metadata?.durationMinutes);
  const price = offering.pricingStartsAt;
  const parsed = typed ? parsePilotServiceDetails(categoryId, metadata?.serviceDetails) : null;
  const serviceDetails = parsed && matchesPilotServiceTerms(parsed, { price, durationMinutes, modes }) ? parsed : null;
  if (serviceDetails && !modes.includes('home')) delete serviceDetails.facts.coverage;
  const bookable = !typed || serviceDetails?.action === 'book';
  const safe = !typed || serviceDetails !== null;
  const description = typeof metadata?.description === 'string' ? metadata.description.trim() || null : null;

  const publicTerms: Pick<BusinessService, 'description' | 'price' | 'durationMinutes' | 'modes' | 'available' | 'serviceDetails'> = {
    description: safe ? description : null,
    price: safe ? price : null,
    durationMinutes: safe ? durationMinutes : null,
    modes: safe ? modes : [],
    available: safe && metadata?.available !== false,
    ...(serviceDetails ? { serviceDetails } : {}),
  };
  return { typed, bookable, publicTerms };
}
