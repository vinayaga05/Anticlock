jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
import { getCategoryImage, getTreeImage, categoryImages, treeImages } from './categoryImages';
import { setCatalogSnapshot } from './catalogState';
import defaults from './catalogDefaults.json';

afterEach(() => setCatalogSnapshot(defaults));
test('all catalog artwork consists of server URLs rather than bundled resource IDs', () => {
  for (const source of [...Object.values(categoryImages),...Object.values(treeImages)]) {
    expect(source).toMatchObject({ uri: expect.stringMatching(/^https:\/\/api\.anticlock\.online\/v1\/catalog\/images\/.*\.webp$/) });
  }
  for (const category of defaults.categories) expect(getCategoryImage(category.id)).toMatchObject({ uri: expect.any(String) });
});
test('admin image changes and clearing images are reflected immediately', () => {
  setCatalogSnapshot({ trees: [{id:'custom',name:'Custom',sortOrder:0,status:'published',imageUrl:'https://example.com/group.webp'}], categories:[
    {id:'custom.service',treeId:'custom',name:'Service',sortOrder:0,status:'published',imageUrl:'https://example.com/service.webp'},
  ] });
  expect(getTreeImage('custom')).toEqual({uri:'https://example.com/group.webp'});
  expect(getCategoryImage('custom.service')).toEqual({uri:'https://example.com/service.webp'});
  setCatalogSnapshot({trees:[],categories:[{...defaults.categories[0],imageUrl:null}]});
  expect(getCategoryImage(defaults.categories[0].id)).toBeUndefined();
});
