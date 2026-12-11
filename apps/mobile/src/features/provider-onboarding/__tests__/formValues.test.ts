import type { ResolvedProviderFormSchema } from '@/features/provider-onboarding/types';
import {
  buildApplicationPayload,
  computeCompletion,
  hydrateFormValues,
  influencerBusinessForm,
  parseNumberInput,
  selectedPilotServiceModes,
  validateField,
  validateFormValues,
  visibleProviderForm,
} from '@/features/provider-onboarding/utils/formValues';

const schema: ResolvedProviderFormSchema = {
  sections: [
    { id: 'basic', title: 'Basic', sortOrder: 1 },
    { id: 'location', title: 'Location', sortOrder: 2 },
    { id: 'profile', title: 'Profile', sortOrder: 3 },
    { id: 'identity', title: 'Identity', sortOrder: 4 },
    { id: 'services', title: 'Services', sortOrder: 5 },
    { id: 'gym', title: 'Gym', sortOrder: 6 },
  ],
  fields: [
    {
      key: 'basic.providerName',
      type: 'text',
      label: 'Business name',
      required: true,
      sectionId: 'basic',
    },
    { key: 'basic.email', type: 'email', label: 'Email', sectionId: 'basic' },
    {
      key: 'location.pincode',
      type: 'text',
      label: 'Pincode',
      required: true,
      sectionId: 'location',
      validation: { pattern: '^[0-9]{6}$' },
    },
    {
      key: 'location.map',
      type: 'location',
      label: 'Map pin',
      sectionId: 'location',
    },
    {
      key: 'location.serviceRadiusKm',
      type: 'number',
      label: 'Service radius',
      sectionId: 'location',
    },
    { key: 'profile.logo', type: 'image', label: 'Logo', sectionId: 'profile' },
    {
      key: 'profile.coverImages',
      type: 'image',
      label: 'Cover images',
      sectionId: 'profile',
    },
    {
      key: 'identity.aadhaarNumber',
      type: 'aadhaar',
      label: 'Aadhaar',
      required: true,
      sectionId: 'identity',
    },
    {
      key: 'identity.idDocument',
      type: 'document',
      label: 'ID document',
      required: true,
      sectionId: 'identity',
    },
    {
      key: 'services.pricingStartsAt',
      type: 'currency',
      label: 'Starting price',
      sectionId: 'services',
    },
    { key: 'gym.openedOn', type: 'date', label: 'Opened on', sectionId: 'gym' },
    {
      key: 'gym.capacity',
      type: 'number',
      label: 'Capacity',
      sectionId: 'gym',
      validation: { min: 1 },
    },
  ],
} as ResolvedProviderFormSchema;

test('referred drafts retain listing fields while leaving identity fields for the owner', () => {
  const referredSchema = influencerBusinessForm(schema);
  expect(referredSchema.sections.map(section => section.id)).not.toContain('identity');
  expect(referredSchema.fields.map(field => field.key)).toEqual(
    expect.arrayContaining(['basic.providerName', 'location.map', 'profile.logo', 'gym.capacity']),
  );
  expect(referredSchema.fields.some(field => field.type === 'document' || field.type === 'aadhaar')).toBe(false);
  expect(schema.fields.some(field => field.type === 'aadhaar')).toBe(true);
});

describe('parseNumberInput', () => {
  it('parses typed numbers and rejects junk', () => {
    expect(parseNumberInput('1,200')).toBe(1200);
    expect(parseNumberInput(' 450.5 ')).toBe(450.5);
    expect(parseNumberInput('₹ 999')).toBe(999);
    expect(parseNumberInput(12)).toBe(12);
    expect(parseNumberInput('12abc')).toBeNull();
    expect(parseNumberInput('')).toBeNull();
    expect(parseNumberInput(undefined)).toBeNull();
  });
});

describe('pinned service form', () => {
  it('counts one delivery mode and only asks for an address when a venue is selected', () => {
    const doctor = resolvePilotServiceTemplate('health.doctors', schema)!;
    const values = {
      'services.online': true,
      'location.pincode': '123',
    };

    const online = computeCompletion(doctor, values, { pilot: true });
    expect(online.errors['location.pincode']).toBeUndefined();
    expect(online.errors['services.atLocation']).toBeUndefined();
    expect(visibleProviderForm(doctor, values, true).sections.map(section => section.id)).not.toContain('location');

    const withVenue = computeCompletion(doctor, { ...values, 'services.atLocation': true }, { pilot: true });
    expect(withVenue.required).toBe(online.required + 2);
    expect(withVenue.errors['location.pincode']).toBeTruthy();
    expect(withVenue.errors['location.map']).toBeTruthy();
  });

  it('places the delivery mode error on the electrician switch and requires its coverage when enabled', () => {
    const electrician = resolvePilotServiceTemplate('home.electrician', schema)!;
    const oldModes = { 'services.atLocation': true };
    const incomplete = computeCompletion(electrician, oldModes, { pilot: true });
    expect(incomplete.errors['services.homeVisit']).toBeTruthy();
    expect(incomplete.errors['services.atLocation']).toBeUndefined();

    const values = { ...oldModes, 'services.homeVisit': true };
    const homeVisit = computeCompletion(electrician, values, { pilot: true });
    expect(selectedPilotServiceModes(electrician, values)).toEqual(['home']);
    expect(homeVisit.required).toBe(incomplete.required + 1);
    expect(homeVisit.errors['services.homeVisit']).toBeUndefined();
    expect(homeVisit.errors['service.coverage']).toBeTruthy();
  });

  it('preserves the previous valid fee and duration when partial numeric edits cannot be saved', () => {
    const doctor = resolvePilotServiceTemplate('health.doctors', schema)!;
    const saved = { commonPayload: { services: { pricingStartsAt: 500, durationMinutes: 30 } } };
    const values = { 'services.pricingStartsAt': '499.50', 'services.durationMinutes': '4' };

    expect(buildApplicationPayload(values, doctor, saved).commonPayload.services).toEqual(saved.commonPayload.services);
    expect(validateFormValues(doctor, values, { pilot: true })).toMatchObject({
      'services.pricingStartsAt': 'Consultation fee (₹) must be a whole number',
      'services.durationMinutes': 'Duration (minutes) must be at least 5',
    });
  });
});

describe('buildApplicationPayload', () => {
  it('parses numbers, maps media aliases and location, keeps Aadhaar out of the payload', () => {
    const result = buildApplicationPayload(
      {
        'basic.providerName': '  Lotus Yoga  ',
        'location.pincode': '600017',
        'location.map': { latitude: '13.04', longitude: '80.23', pinConfirmed: true },
        'location.serviceRadiusKm': '12',
        'profile.logo': 'media-logo',
        'profile.coverImages': ['c1', 'c2'],
        'identity.aadhaarNumber': '1234 5678 9012',
        'identity.idDocument': 'ignored',
        'services.pricingStartsAt': '1,499',
        'gym.capacity': '40',
        'gym.openedOn': '2024-02-01',
      },
      schema,
    );
    expect(result.commonPayload).toEqual({
      basic: { providerName: 'Lotus Yoga' },
      location: {
        pincode: '600017',
        latitude: 13.04,
        longitude: 80.23,
        pinConfirmed: true,
        serviceRadiusKm: 12,
      },
      profile: { logoMediaId: 'media-logo', coverMediaIds: ['c1', 'c2'] },
      services: { pricingStartsAt: 1499 },
    });
    expect(result.dynamicPayload).toEqual({
      'gym.capacity': 40,
      'gym.openedOn': '2024-02-01',
    });
    expect(result.aadhaarNumber).toBe('123456789012');
    expect(JSON.stringify(result.commonPayload)).not.toContain('1234');
  });

  it('omits half-typed numbers so an autosave never fails, and clears emptied values', () => {
    const result = buildApplicationPayload(
      {
        'services.pricingStartsAt': '12a',
        'gym.capacity': '',
        'basic.email': '   ',
      },
      schema,
    );
    expect(result.commonPayload.services).toEqual({});
    expect(result.commonPayload.basic).toEqual({});
    expect(result.dynamicPayload).toEqual({ 'gym.capacity': null });
    expect(result.aadhaarNumber).toBeUndefined();
  });

  it('keeps the last saved number while a value is half-typed', () => {
    const saved = {
      commonPayload: {
        services: { pricingStartsAt: 1500 },
        location: { latitude: 13.04, longitude: 80.23, serviceRadiusKm: 8 },
      },
    } as never;
    const result = buildApplicationPayload(
      {
        'services.pricingStartsAt': '1500.',
        'location.map': { latitude: '13.', longitude: '-' },
        'location.serviceRadiusKm': '-',
        'gym.capacity': '4x',
      },
      schema,
      saved,
    );
    expect(result.commonPayload.services).toEqual({ pricingStartsAt: 1500 });
    expect(result.commonPayload.location).toEqual({
      latitude: 13.04,
      longitude: 80.23,
      pinConfirmed: false,
      serviceRadiusKm: 8,
    });
    // Dynamic keys merge individually on the API, so an unsent key is kept.
    expect(result.dynamicPayload).toEqual({});

    // A deliberately emptied value is still cleared.
    const cleared = buildApplicationPayload(
      { 'services.pricingStartsAt': '', 'location.map': { latitude: '', longitude: '' } },
      schema,
      saved,
    );
    expect(cleared.commonPayload.services).toEqual({});
    expect(cleared.commonPayload.location).toEqual({});
  });
});

describe('hydrateFormValues', () => {
  it('reverses aliases, location and numbers for editing', () => {
    const values = hydrateFormValues(
      {
        commonPayload: {
          basic: { providerName: 'Lotus' },
          location: { latitude: 13.04, longitude: 80.23, serviceRadiusKm: 12 },
          profile: { logoMediaId: 'media-logo', coverMediaIds: ['c1'] },
        },
        dynamicPayload: { 'gym.capacity': 40 },
      },
      schema,
    );
    expect(values['profile.logo']).toBe('media-logo');
    expect(values['profile.coverImages']).toEqual(['c1']);
    expect(values['location.map']).toEqual({
      latitude: '13.04',
      longitude: '80.23',
      pinConfirmed: false,
    });
    expect(values['location.serviceRadiusKm']).toBe('12');
    expect(values['gym.capacity']).toBe('40');
  });
});

describe('validation', () => {
  const field = (key: string) => schema.fields.find(f => f.key === key)!;
  it('flags field-level problems', () => {
    expect(validateField(field('basic.providerName'), '')).toBe(
      'Business name is required',
    );
    expect(validateField(field('basic.email'), 'nope')).toBe(
      'Enter a valid email address',
    );
    expect(validateField(field('location.pincode'), '6000')).toBe(
      'Enter a valid pincode',
    );
    expect(validateField(field('gym.capacity'), '0')).toBe(
      'Capacity must be at least 1',
    );
    expect(validateField(field('services.pricingStartsAt'), 'abc')).toBe(
      'Starting price must be a number',
    );
    expect(
      validateField(field('location.map'), { latitude: '200', longitude: '1' }),
    ).toBe('Confirm a pin for the business entrance before submitting');
    expect(validateField(field('identity.aadhaarNumber'), '1234')).toBe(
      'Aadhaar must be 12 digits',
    );
    expect(
      validateField(field('identity.aadhaarNumber'), '', {
        aadhaarSaved: true,
      }),
    ).toBeNull();
    expect(validateField(field('identity.idDocument'), undefined)).toBe(
      'Upload id document',
    );
    expect(
      validateField(field('identity.idDocument'), undefined, {
        hasDocument: true,
      }),
    ).toBeNull();
  });

  it('requires a booking method and a closing time after opening', () => {
    const withModes = {
      ...schema,
      fields: [
        ...schema.fields,
        { key: 'services.atLocation', type: 'boolean', label: 'At location', sectionId: 'services' },
        { key: 'services.homeVisit', type: 'boolean', label: 'Home visit', sectionId: 'services' },
        { key: 'services.online', type: 'boolean', label: 'Online', sectionId: 'services' },
        { key: 'availability.openingTime', type: 'time', label: 'Opening', sectionId: 'availability' },
        { key: 'availability.closingTime', type: 'time', label: 'Closing', sectionId: 'availability' },
      ],
    } as ResolvedProviderFormSchema;
    const errors = validateFormValues(withModes, {
      'availability.openingTime': '18:00',
      'availability.closingTime': '09:00',
    });
    expect(errors['services.atLocation']).toBe(
      'Choose at least one way customers can book you',
    );
    expect(errors['availability.closingTime']).toBe(
      'Closing time must be after opening time',
    );
    const ok = validateFormValues(withModes, {
      'services.online': true,
      'availability.openingTime': '09:00',
      'availability.closingTime': '18:00',
      'location.map': { latitude: '13.08', longitude: '80.27' },
    });
    expect(ok['services.atLocation']).toBeUndefined();
    expect(ok['availability.closingTime']).toBeUndefined();
  });

  it('computes required completion including documents', () => {
    const values = {
      'basic.providerName': 'Lotus',
      'location.pincode': '600017',
    };
    expect(computeCompletion(schema, values).done).toBe(1);
    const full = computeCompletion(schema, values, {
      documentKeys: ['identity.idDocument'],
      aadhaarSaved: true,
    });
    expect(full).toMatchObject({ required: 3, done: 3 });
    expect(
      validateFormValues(schema, { ...values, 'basic.email': 'x' })[
        'basic.email'
      ],
    ).toBeTruthy();
  });
});
import { resolvePilotServiceTemplate } from '@anticlock/contracts';
