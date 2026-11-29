jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
import { getAllCategories, getCategoriesByTree, getCategory, getTrees, matchesCategoryOffering, searchCatalog } from './catalog';
import { getCatalogSnapshot, setCatalogSnapshot } from './catalogState';
import defaults from './catalogDefaults.json';
import original from './__fixtures__/needs-original.json';
import api from '../../../../../api/src/seed/catalog.json';

afterEach(() => setCatalogSnapshot(defaults));
test('enables exactly the requested ten groups and nine services in each', () => {
  expect(getTrees().map(t => t.name)).toEqual(['Health','Needs','Fitness & Beauty Spa','Coaching & Training','Sports','Travel & Event','Indian Medicine & Wellness','Hotels & Restaurants','Services','Entertainment']);
  expect(getAllCategories()).toHaveLength(90);
  for (const tree of getTrees()) {
    expect(getCategoriesByTree(tree.id)).toHaveLength(9);
    expect(tree.serviceCount).toBe(9);
  }
  expect(getAllCategories().find(c => c.id === 'fitness.womens')).toBeUndefined();
  expect(getCategoriesByTree('ecommerce')).toEqual([]);
});
test('retains historical IDs for saved providers, bookings and grouped service matches', () => {
  for (const [id] of original.categories) expect(getCategory(String(id))).toBeDefined();
  expect(matchesCategoryOffering('home.plumber','home.carpenter')).toBe(true);
  expect(matchesCategoryOffering('health.doctors','health.hospitals')).toBe(true);
  expect(matchesCategoryOffering('home.electrician','home.ac')).toBe(true);
});
test('API and offline defaults agree exactly', () => { expect(defaults).toEqual(api); });
test('admin changes update names, order, new services, search and visibility without an app release', () => {
  setCatalogSnapshot({ trees: [{id:'custom',name:'Custom group',sortOrder:0,status:'published'}], categories:[
    { id:'custom.second',treeId:'custom',name:'Second',sortOrder:2,status:'published' },
    { id:'custom.first',treeId:'custom',name:'First',sortOrder:1,status:'published' },
    { id:'custom.hidden',treeId:'custom',name:'Hidden',sortOrder:0,status:'draft' },
  ] });
  expect(getTrees().map(t => t.name)).toEqual(['Custom group']);
  expect(getCategoriesByTree('custom' as any).map(c => c.name)).toEqual(['First','Second']);
  expect(searchCatalog('Hidden').categories).toEqual([]);
  expect(searchCatalog('First').categories.map(c => c.id)).toEqual(['custom.first']);
  setCatalogSnapshot({ ...getCatalogSnapshot(), trees:[] });
  expect(getAllCategories()).toEqual([]);
});
test('an intentionally empty server catalog never restores disabled bundled services', () => {
  setCatalogSnapshot({ trees:[],categories:[] });
  expect(getTrees()).toEqual([]);
  expect(searchCatalog('').categories).toEqual([]);
});

test('derived catalog objects stay stable between renders until configuration changes', () => {
  expect(getTrees()).toBe(getTrees());
  expect(getCategory('home.plumber')).toBe(getCategory('home.plumber'));
});

test('Entertainment contains exactly the newly requested categories in order', () => {
  expect(getCategoriesByTree('entertainment').map(c => c.name)).toEqual([
    'Food','Love','Devotional','Motivation','Story','Cinema & Shows','Dance & Singing','Comedy','AI Video',
  ]);
});
