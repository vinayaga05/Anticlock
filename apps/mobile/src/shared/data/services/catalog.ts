import { getCatalogSnapshot } from './catalogState';
import { treeColors, type TreeColorId } from '@/shared/theme/colors';
import { serviceCategories } from './serviceCategories';
import { serviceTrees } from './serviceTrees';
import {
  marketplaceCourses,
  marketplaceEvents,
  marketplaceProducts,
  marketplaceProviders,
  serviceRequests,
  universalBookings,
} from './providers';
import {
  CtaConfig,
  MarketplaceCourse,
  MarketplaceEvent,
  MarketplaceProduct,
  MarketplaceProvider,
  ServiceActionType,
  ServiceCategory,
  ServiceTree,
  ServiceTreeId,
} from './serviceTypes';

let categorySource: ReturnType<typeof getCatalogSnapshot> | undefined;
let categoryCache: ServiceCategory[] = [];
let treeSource: ReturnType<typeof getCatalogSnapshot> | undefined;
let treeCache: ServiceTree[] = [];
function currentCategories(): ServiceCategory[] {
  const snapshot = getCatalogSnapshot();
  if (categorySource === snapshot) return categoryCache;
  categorySource = snapshot;
  categoryCache = snapshot.categories.map(c => {
    const local = serviceCategories.find(existing => existing.id === c.id);
    return { ...local, id: c.id, treeId: c.treeId as ServiceTreeId,
      parentId: c.parentId ?? undefined, hiddenFromBrowse: c.status !== 'published',
      imageUrl: c.imageUrl, name: c.name, order: c.sortOrder, description: c.description ?? local?.description ?? '',
      icon: c.icon || local?.icon || 'home', actionType: (c.actionType ?? local?.actionType ?? 'service_request') as ServiceActionType,
      features: local?.features ?? ['provider_search', 'enquiry'],
    };
  });
  return categoryCache;
}
export function getTrees(): ServiceTree[] {
  const snapshot = getCatalogSnapshot();
  if (treeSource === snapshot) return treeCache;
  treeSource = snapshot;
  treeCache = snapshot.trees.filter(t => t.status === 'published')
    .sort((a,b) => a.sortOrder - b.sortOrder).map(t => ({
      imageUrl: t.imageUrl, id: t.id as ServiceTreeId, name: t.name, description: t.description ?? '',
      icon: t.icon || serviceTrees.find(local => local.id === t.id)?.icon || 'home',
      accent: t.accentColor ?? '#0054AD', serviceCount: getCategoriesByTree(t.id as ServiceTreeId).length,
    }));
  return treeCache;
}
export function getTree(treeId: string): ServiceTree | undefined {
  return getTrees().find(t => t.id === treeId);
}
export function getTreeAccent(treeId: string): string | undefined {
  if (Object.hasOwn(treeColors, treeId)) {
    return treeColors[treeId as TreeColorId].accent;
  }
  return getTree(treeId)?.accent;
}
export function getCategoriesByTree(treeId: ServiceTreeId): ServiceCategory[] {
  if (!getCatalogSnapshot().trees.some(t => t.id === treeId && t.status === 'published')) return [];
  return currentCategories().filter(c => c.treeId === treeId && !c.parentId && !c.hiddenFromBrowse)
    .sort((a,b) => a.order - b.order);
}
export function getChildCategories(parentId: string): ServiceCategory[] {
  return currentCategories().filter(c => c.parentId === parentId && !c.hiddenFromBrowse)
    .sort((a,b) => a.order - b.order);
}
export function getCategory(categoryId: string): ServiceCategory | undefined {
  return currentCategories().find(c => c.id === categoryId) ?? serviceCategories.find(c => c.id === categoryId);
}
export function getAllCategories(): ServiceCategory[] {
  const enabledTrees = new Set(getTrees().map(t => t.id));
  const categories = currentCategories();
  return categories.filter(c => !c.hiddenFromBrowse && enabledTrees.has(c.treeId)
    && (!c.parentId || categories.some(p => p.id === c.parentId && !p.hiddenFromBrowse)));
}

export function matchesCategoryOffering(categoryId: string, offeringId: string): boolean {
  return offeringId === categoryId ||
    offeringId.startsWith(`${categoryId}.`) ||
    getCategory(offeringId)?.parentId === categoryId ||
    getCatalogSnapshot().aliases?.[offeringId] === categoryId;
}

export function getProvidersForCategory(
  categoryId: string,
): MarketplaceProvider[] {
  const matched = marketplaceProviders.filter(p =>
    p.categoryIds.some(id => matchesCategoryOffering(categoryId, id)),
  );
  if (matched.length > 0) return matched;

  const category = getCategory(categoryId);
  if (!category || category.treeId === 'rooms_restaurant') return [];

  return marketplaceProviders.filter(p => p.actionType === category.actionType);
}

export function getProvider(
  providerId: string,
): MarketplaceProvider | undefined {
  return marketplaceProviders.find(p => p.id === providerId);
}

export function getEventsForCategory(categoryId: string): MarketplaceEvent[] {
  const direct = marketplaceEvents.filter(e => matchesCategoryOffering(categoryId, e.categoryId));
  if (direct.length) return direct;
  const category = getCategory(categoryId);
  if (
    category?.actionType === 'event_booking' ||
    category?.actionType === 'transport_booking'
  ) {
    return marketplaceEvents;
  }
  return [];
}

export function getEvent(eventId: string): MarketplaceEvent | undefined {
  return marketplaceEvents.find(e => e.id === eventId);
}

export function getCoursesForCategory(categoryId: string): MarketplaceCourse[] {
  const direct = marketplaceCourses.filter(c => matchesCategoryOffering(categoryId, c.categoryId));
  if (direct.length) return direct;
  const category = getCategory(categoryId);
  if (category?.actionType === 'course_enrollment') return marketplaceCourses;
  return [];
}

export function getCourse(courseId: string): MarketplaceCourse | undefined {
  return marketplaceCourses.find(c => c.id === courseId);
}

export function getProductsForCategory(
  categoryId: string,
): MarketplaceProduct[] {
  const direct = marketplaceProducts.filter(p => matchesCategoryOffering(categoryId, p.categoryId));
  if (direct.length) return direct;
  const category = getCategory(categoryId);
  if (
    category?.actionType === 'product_purchase' ||
    category?.actionType === 'property_enquiry'
  ) {
    return marketplaceProducts.filter(p =>
      category.actionType === 'property_enquiry' ? p.isProperty : !p.isProperty,
    );
  }
  return [];
}

export function getProduct(productId: string): MarketplaceProduct | undefined {
  return marketplaceProducts.find(p => p.id === productId);
}

export function resolvePrimaryCta(actionType: ServiceActionType): CtaConfig {
  switch (actionType) {
    case 'appointment':
      return {
        label: 'Book appointment',
        icon: 'calendar',
        action: 'schedule',
      };
    case 'class_booking':
      return { label: 'Book class', icon: 'calendar', action: 'schedule' };
    case 'membership':
      return {
        label: 'View memberships',
        icon: 'clipboard',
        action: 'membership',
      };
    case 'event_booking':
      return { label: 'Book trip', icon: 'globe', action: 'event_book' };
    case 'transport_booking':
      return { label: 'Book transport', icon: 'truck', action: 'event_book' };
    case 'home_service':
    case 'service_request':
      return { label: 'Request service', icon: 'clipboard', action: 'request' };
    case 'course_enrollment':
      return { label: 'Enroll now', icon: 'clipboard', action: 'enroll' };
    case 'product_purchase':
      return { label: 'Add to cart', icon: 'cart', action: 'cart' };
    case 'property_enquiry':
      return { label: 'Contact seller', icon: 'messages', action: 'enquiry' };
    default:
      return { label: 'Continue', icon: 'chevron-right', action: 'schedule' };
  }
}

export function searchCatalog(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) {
    return {
      categories: getAllCategories().slice(0, 8),
      providers: marketplaceProviders.slice(0, 6),
      products: marketplaceProducts.slice(0, 6),
      events: marketplaceEvents.slice(0, 4),
      courses: marketplaceCourses.slice(0, 4),
    };
  }

  const matches = (...values: Array<string | undefined>) =>
    values.some(value => value?.toLowerCase().includes(q));
  const categoryContext = (categoryId: string) => {
    const category = getCategory(categoryId);
    const tree = category ? getTree(category.treeId) : undefined;
    return [category?.name, category?.description, tree?.name];
  };

  return {
    categories: getAllCategories().filter(category =>
      matches(
        category.name,
        category.description,
        getTree(category.treeId)?.name,
      ),
    ),
    providers: marketplaceProviders.filter(provider =>
      matches(
        provider.name,
        provider.type,
        provider.subtitle,
        ...provider.categoryIds.flatMap(categoryContext),
      ),
    ),
    products: marketplaceProducts.filter(product =>
      matches(
        product.name,
        product.description,
        ...categoryContext(product.categoryId),
      ),
    ),
    events: marketplaceEvents.filter(event =>
      matches(
        event.title,
        event.destination,
        event.organizer,
        ...categoryContext(event.categoryId),
      ),
    ),
    courses: marketplaceCourses.filter(course =>
      matches(
        course.title,
        course.instructor,
        course.level,
        ...categoryContext(course.categoryId),
      ),
    ),
  };
}

export function getUniversalBookings() {
  return universalBookings;
}

export function getServiceRequests() {
  return serviceRequests;
}

export function getEcommerceCategories() {
  return getCategoriesByTree('ecommerce');
}
