import { getCategory } from './catalog';
import type { searchCatalog } from './catalog';

/** Entertainment is unavailable in Needs and new business service selection. */
export function isEntertainmentService(categoryId?: string | null, treeId?: string | null): boolean {
  return treeId === 'entertainment'
    || categoryId === 'entertainment'
    || categoryId?.startsWith('entertainment.') === true
    || Boolean(categoryId && getCategory(categoryId)?.treeId === 'entertainment');
}

export function filterNeedsSearchResults(results: ReturnType<typeof searchCatalog>): ReturnType<typeof searchCatalog> {
  return {
    categories: results.categories.filter(category => !isEntertainmentService(category.id, category.treeId)),
    providers: results.providers.filter(provider =>
      !isEntertainmentService(provider.matchedCategoryId)
      && !provider.categoryIds.some(categoryId => isEntertainmentService(categoryId)),
    ),
    products: results.products.filter(product => !isEntertainmentService(product.categoryId)),
    events: results.events.filter(event => !isEntertainmentService(event.categoryId)),
    courses: results.courses.filter(course => !isEntertainmentService(course.categoryId)),
  };
}
