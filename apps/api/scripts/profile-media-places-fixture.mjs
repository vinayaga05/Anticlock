// Optional preload for the disposable end-to-end API. Never contact Places.
import assert from 'node:assert/strict';
const target = new URL(process.env.DATABASE_URL);
assert.equal(process.env.PROFILE_MEDIA_DISPOSABLE, 'yes');
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.port, '55498');
assert.equal(process.env.API_PORT, '4198');
assert.equal(process.env.API_HOST, '127.0.0.1');
process.env.GOOGLE_PLACES_API_KEY = 'fixture-only';
process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'places.googleapis.com') return originalFetch(input, options);
  if (url.pathname.endsWith('/media'))
    return Response.json({ photoUri: 'https://photos.example.invalid/place.png' });
  const search = url.pathname.endsWith(':searchText');
  const isPublic = search
    ? JSON.parse(options.body).textQuery.startsWith('Public fixture,')
    : url.pathname.endsWith('/published');
  const id = isPublic ? 'published' : 'candidate';
  const place = {
    id,
    displayName: { text: isPublic ? 'Public fixture' : 'Fixture clinic' },
    formattedAddress: isPublic ? 'White Town, Pondicherry 605001' : 'Fixture Test Road',
    photos: [
      {
        name: 'places/' + id + '/photos/mock',
        authorAttributions: [{ displayName: 'Fixture photographer' }],
      },
    ],
  };
  return Response.json(search ? { places: [place] } : place);
};
