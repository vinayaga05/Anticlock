function edition(os: 'android' | 'ios') {
  jest.resetModules();
  jest.doMock('react-native', () => ({ Platform: { OS: os } }));
  return require('./releaseFeatures') as typeof import('./releaseFeatures');
}
afterEach(() => jest.dontMock('react-native'));

test.each(['android', 'ios'] as const)('%s preserves Health, Fitness, Wellness and other service data', os => {
  const policy = edition(os);
  const rows = [
    { id: 'health.doctors', treeId: 'health' },
    { id: 'fitness.yoga', treeId: 'fitness' },
    { id: 'wellness.nutrition_clinical', treeId: 'wellness' },
    { id: 'beauty.massage', treeId: 'beauty_spa' },
    { id: 'home.plumber', treeId: 'home_services' },
  ];
  expect(policy.healthFeaturesEnabled).toBe(true);
  expect(policy.releaseRecords(rows)).toBe(rows);
  expect(policy.releaseResponse({ data: rows })).toEqual({ data: rows });
  expect(policy.isHealthRoute('DoctorProfile', { categoryId: 'health.doctors' })).toBe(false);
  expect(policy.isHealthRoute('FitnessHome')).toBe(false);
  expect(policy.isHealthRequest('/v1/fitness/assessment')).toBe(false);
  expect(policy.isHealthRequest('/v1/catalog/categories?treeId=health')).toBe(false);
  expect(policy.isHealthRequest('/v1/bookings', { categoryId: 'health.doctors' })).toBe(false);
});
