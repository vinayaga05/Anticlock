jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
import { getCategory, searchCatalog } from './catalog';
import { getCatalogSnapshot, setCatalogSnapshot } from './catalogState';
import { filterNeedsSearchResults, isEntertainmentService } from './serviceAvailability';

it('recognizes Entertainment IDs and API tree metadata without hiding travel entertainment services', () => {
  expect(isEntertainmentService('entertainment.food')).toBe(true);
  expect(isEntertainmentService('new-api-id', 'entertainment')).toBe(true);
  expect(isEntertainmentService('tours.entertainment')).toBe(false);
  expect(isEntertainmentService('home.plumber')).toBe(false);
});

it('honors live catalog mappings for categories with opaque IDs', () => {
  const snapshot = getCatalogSnapshot();
  try {
    setCatalogSnapshot({ ...snapshot, categories: [...snapshot.categories, {
      id: 'opaque-new-service', treeId: 'entertainment', name: 'New service', sortOrder: 99, status: 'published',
    }] });
    expect(isEntertainmentService('opaque-new-service')).toBe(true);
  } finally { setCatalogSnapshot(snapshot); }
});

it('removes Entertainment from every Needs result section, including API providers', () => {
  const base = searchCatalog('');
  const results = filterNeedsSearchResults({
    categories: [getCategory('entertainment.food')!, getCategory('home.plumber')!],
    providers: [
      { ...base.providers[0]!, id: 'excluded', categoryIds: ['entertainment.food'] },
      { ...base.providers[0]!, id: 'included', categoryIds: ['home.plumber'] },
      { ...base.providers[0]!, id: 'excluded-match', categoryIds: ['home.plumber'], matchedCategoryId: 'entertainment.comedy' },
    ],
    products: [
      { ...base.products[0]!, id: 'excluded', categoryId: 'entertainment.food' },
      { ...base.products[0]!, id: 'included', categoryId: 'home.plumber' },
    ],
    events: [
      { ...base.events[0]!, id: 'excluded', categoryId: 'entertainment.food' },
      { ...base.events[0]!, id: 'included', categoryId: 'tours.entertainment' },
    ],
    courses: [
      { ...base.courses[0]!, id: 'excluded', categoryId: 'entertainment.food' },
      { ...base.courses[0]!, id: 'included', categoryId: 'home.plumber' },
    ],
  });
  expect(results.categories.map(item => item.id)).toEqual(['home.plumber']);
  for (const section of [results.providers, results.products, results.events, results.courses]) {
    expect(section.map(item => item.id)).toEqual(['included']);
  }
});
