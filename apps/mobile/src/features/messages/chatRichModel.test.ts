import { chatRichPayloadSchema } from '@anticlock/contracts';
import { parseKnockShareLink } from './chatRichModel';

jest.mock('@/shared/services/storage', () => ({
  storage: { getString: () => undefined, set: jest.fn() },
}));
jest.mock('@/shared/api/client', () => ({ apiClient: { get: jest.fn() } }));

const id = '4b679400-aeb1-4ab8-b8d8-d7028c064072';

it('converts known Knock links into typed item references', () => {
  expect(
    parseKnockShareLink(`https://anticlock.online/reels/${id}?ignored=1`),
  ).toEqual({ kind: 'clip', id });
  expect(parseKnockShareLink(`https://anticlock.app/flash/${id}`)).toEqual({
    kind: 'flash',
    id,
  });
  expect(parseKnockShareLink(`anticlock://provider/${id}`)).toEqual({
    kind: 'profile',
    id,
    profileType: 'business',
  });
  expect(
    parseKnockShareLink(
      `https://anticlock.online/profile?profileType=personal&profileId=${id}`,
    ),
  ).toEqual({ kind: 'profile', id, profileType: 'personal' });
  expect(
    parseKnockShareLink(`https://unrelated.invalid/reels/${id}`),
  ).toBeNull();
  expect(
    parseKnockShareLink(`https://anticlock.online/flash/${id}/comments`),
  ).toBeNull();
});

it('validates contact fields, poll choices, and local reaction IDs', () => {
  expect(
    chatRichPayloadSchema.safeParse({
      kind: 'contact',
      displayName: 'Example Person',
      phones: [],
      emails: [],
    }).success,
  ).toBe(false);
  expect(
    chatRichPayloadSchema.parse({
      kind: 'contact',
      displayName: 'Example Person',
      phones: [],
      emails: ['example@example.com'],
      notes: 'Private note',
    }),
  ).toEqual({
    kind: 'contact',
    displayName: 'Example Person',
    phones: [],
    emails: ['example@example.com'],
  });
  expect(
    chatRichPayloadSchema.safeParse({
      kind: 'poll',
      question: 'Day?',
      options: ['Friday', ' friday '],
      multiple: true,
    }).success,
  ).toBe(false);
  expect(
    chatRichPayloadSchema.safeParse({
      kind: 'gif',
      id: 'https://unrelated.invalid/remote.gif',
    }).success,
  ).toBe(false);
  expect(
    chatRichPayloadSchema.safeParse({ kind: 'gif', id: 'gif-wave' }).success,
  ).toBe(true);
});
