jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
import { getTrees, getAllCategories, getCategoriesByTree, searchCatalog } from '@/shared/data/services';
test('Android uses the selected admin catalog including Health and combined beauty services', () => {
  expect(getTrees()).toHaveLength(10);
  expect(getAllCategories()).toHaveLength(90);
  expect(getCategoriesByTree('beauty_spa')).toEqual([]);
  expect(getCategoriesByTree('fitness').map(c => c.id)).toContain('beauty.massage');
  for (const query of ['doctor','yoga','nutrition','plumb','carpenter']) expect(searchCatalog(query).categories.length).toBeGreaterThan(0);
  expect(searchCatalog('AI Courses').categories).toEqual([]);
});
