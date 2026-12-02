import { businessFixture } from './businessTestFixture';
import {
  buildBusinessProfileUpdate,
  buildBusinessServicesUpdate,
  businessProfileDraft,
  businessServiceDraft,
  newBusinessServiceDraft,
} from './businessWorkspaceForms';

test('owner profile keeps real coordinates and schedule, normalizes optional website and brand fields', () => {
  const draft = businessProfileDraft(businessFixture());
  expect(draft.workingDays).toEqual(['Mon', 'Tue']);
  const body = buildBusinessProfileUpdate({
    ...draft,
    name: ' Mira Studio ',
    website: 'example.test/about',
    certifications: ' Certificate A \n\n Certificate B ',
    languages: ' Tamil, English ',
    yearsInBusiness: '0',
  });
  expect(body).toMatchObject({
    name: 'Mira Studio',
    website: 'https://example.test/about',
    certifications: ['Certificate A', 'Certificate B'],
    languages: ['Tamil', 'English'],
    yearsInBusiness: 0,
    latitude: 13,
    longitude: 80,
    workingDays: ['Mon', 'Tue'],
    openingTime: '09:00',
    closingTime: '18:00',
  });
});
test.each([
  { name: 'A' },
  { description: 'short' },
  { brandAccentColor: '#fff' },
  { website: 'https://user:password@example.test' },
  { latitude: '91' },
  { longitude: '' },
  { closingTime: '08:00' },
  { openingTime: '25:00' },
  { serviceRadiusKm: '0' },
  { yearsInBusiness: '1.5' },
  { phone: '123' },
  { email: 'invalid' },
])('rejects invalid owner data before an API request: %j', patch => {
  expect(() =>
    buildBusinessProfileUpdate({
      ...businessProfileDraft(businessFixture()),
      ...patch,
    }),
  ).toThrow();
});
test('service replacement preserves rupee units, modes and availability; blank optional values become null', () => {
  const service = businessServiceDraft(businessFixture().services[0]);
  expect(
    buildBusinessServicesUpdate([
      {
        ...service,
        description: '  Updated service  ',
        price: '0',
        durationMinutes: '',
        available: false,
      },
    ]),
  ).toEqual({
    services: [
      {
        categoryId: 'service-1',
        description: 'Updated service',
        price: 0,
        durationMinutes: null,
        modes: ['center', 'home'],
        available: false,
      },
    ],
  });
});
test.each([
  { price: '-1' },
  { price: '2.5' },
  { durationMinutes: '4' },
  { durationMinutes: '481' },
  { modes: [] },
])('rejects invalid service data: %j', patch => {
  expect(() =>
    buildBusinessServicesUpdate([
      { ...businessServiceDraft(businessFixture().services[0]), ...patch },
    ]),
  ).toThrow();
});
test('service replacement rejects an empty set and duplicate categories', () => {
  const service = businessServiceDraft(businessFixture().services[0]);
  expect(() => buildBusinessServicesUpdate([])).toThrow();
  expect(() => buildBusinessServicesUpdate([service, service])).toThrow();
});

test('tuition requires category facts and projects a contact offer without a duration or hidden answers', () => {
  const draft = newBusinessServiceDraft(
    { id: 'course.school_tuition', name: 'School Tuition' },
    true,
  );
  expect(() => buildBusinessServicesUpdate([draft])).toThrow(/grades/);
  expect(
    buildBusinessServicesUpdate([
      {
        ...draft,
        modes: ['online'],
        serviceValues: {
          'service.grades': '8–10',
          'service.subjects': 'Mathematics',
          'service.lessonFormat': 'group',
          'service.feeBasis': 'Monthly',
          'service.publicPhone': '+91 99999 88888',
          'service.registrationNumber': 'private',
        },
      },
    ]).services[0],
  ).toMatchObject({
    price: null,
    durationMinutes: null,
    modes: ['online'],
    serviceDetails: {
      templateId: 'tuition',
      action: 'contact',
      pricingType: 'on_request',
      facts: {
        grades: '8–10',
        subjects: 'Mathematics',
        lessonFormat: 'group',
        feeBasis: 'Monthly',
      },
      publicPhone: '+91 99999 88888',
    },
  });
});
