import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { sql } from 'drizzle-orm';

const target = process.env.DIRECTORY_MANAGEMENT_TEST_DATABASE_URL;

it('preserves listing source data and metadata across management edits', { skip: !target }, async () => {
  const local = new URL(target!);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(local.hostname));
  assert.match(local.pathname, /test/);
  process.env.DATABASE_URL = target;
  const { db, sql: database } = await import('../db/client.js');
  const { shopGoogleColumns } = await import('../shop/shopDirectoryGoogleCache.js');
  const { lookupKey } = await import('../directory/serviceGoogleCache.js');
  const {
    createDirectoryListing, directoryListingCreateSchema, directoryListingFilters, directoryListingPatchSchema,
    directoryManagementOptions, listDirectoryListings, previewDirectoryListingCreate, readDirectoryListing, updateDirectoryListing,
  } = await import('../directory/adminDirectoryListings.js');
  const actor = randomUUID();
  const shopId = randomUUID();
  const serviceId = randomUUID();
  const sourceFeature = BigInt('0x' + shopId.split('-')[0]).toString();
  const shopSource = `https://www.openstreetmap.org/node/${sourceFeature}`;
  const product = { name: 'Test product', url: 'https://merchant.example/item', checkedAt: '2026-12-31',
    imageUrl: 'https://merchant.example/item.png', price: { paise: 65000, observedOn: '2026-12-31' } };

  try {
    const shopInput = directoryListingCreateSchema.parse({
      sourceId: shopId, name: 'Managed test shop ' + actor, category: 'Textiles', district: 'Pondicherry',
      latitude: 11.93, longitude: 79.82, address: 'Current Road', locality: 'Town Centre',
      phone: '0440000000', districtCode: 'fixture-district', ward: 'Ward 1', wardCode: 'fixture-ward',
      sourceName: 'OpenStreetMap contributors', sourceUrl: shopSource, license: 'ODbL-1.0',
      sourceObservedAt: '2026-12-31T00:00:00Z', sourceUpdatedAt: '2026-12-30T00:00:00Z',
      englishName: 'English shop name', shopTag: 'clothes', merchantProducts: [product],
    });
    assert.deepEqual(await previewDirectoryListingCreate('shop', shopInput), { sourceUrl: shopSource, duplicate: false });
    const createdShop = await createDirectoryListing('shop', actor, shopInput);
    assert.equal(createdShop.id, shopId);
    assert.equal(createdShop.district, 'Puducherry');
    assert.equal(createdShop.visible, false);
    assert.deepEqual(createdShop.merchantProducts, [product]);
    const shopOptions = await directoryManagementOptions('shop');
    assert.ok(shopOptions.districts.includes('Puducherry'));
    assert.ok(shopOptions.categories.some(category => category.value === 'Textiles'));
    const alternateUrl = directoryListingCreateSchema.parse({ ...shopInput, sourceId: randomUUID(),
      sourceUrl: `https://openstreetmap.org/node/${sourceFeature}/?source=alternate` });
    assert.deepEqual(await previewDirectoryListingCreate('shop', alternateUrl), { sourceUrl: shopSource, duplicate: true });
    await assert.rejects(createDirectoryListing('shop', actor, alternateUrl), { code: 'duplicate_listing' });

    const [matchRow] = await db.execute<{ branchKey: string }>(sql`
      SELECT ${shopGoogleColumns} FROM shop_directory_entries WHERE source_id = ${shopId}::uuid`);
    const placeId = 'test-place';
    const cache = {
      placeId, branchKey: matchRow!.branchKey, rating: 4.5, userRatingCount: 33,
      googleMapsUri: 'https://maps.google.com/example',
      photo: { src: 'https://example.com/photo.jpg', authorAttributions: [{ displayName: 'Contributor' }] },
    };
    await db.execute(sql`UPDATE shop_directory_entries SET google_place_id=${placeId},
      google_details=${JSON.stringify(cache)}::jsonb,
      google_lookup_key=${lookupKey(matchRow!.branchKey, placeId, { photo: false, rating: false, userRatingCount: false })},
      google_recheck_key='previous-check'
      WHERE source_id = ${shopId}::uuid`);
    const before = await readDirectoryListing('shop', shopId);
    const edited = await updateDirectoryListing('shop', shopId, actor,
      directoryListingPatchSchema.parse({ version: before.version, phone: null, visible: true }));
    assert.equal(edited.phone, null);
    assert.equal(edited.visible, true);
    assert.equal(edited.googleMatched, true);
    assert.equal(edited.googleDetails?.rating, 4.5);
    assert.equal(edited.googleDetails?.photo?.authorAttributions[0]?.displayName, 'Contributor');
    assert.deepEqual(edited.merchantProducts, [product]);
    await assert.rejects(updateDirectoryListing('shop', shopId, actor,
      directoryListingPatchSchema.parse({ version: before.version, visible: false })), { code: 'listing_changed' });

    const relocated = await updateDirectoryListing('shop', shopId, actor,
      directoryListingPatchSchema.parse({ version: edited.version, address: 'New Road', ward: 'Ward 2' }));
    assert.equal(relocated.googleMatched, false);
    assert.equal(relocated.googleDetails, undefined);
    assert.equal(relocated.wardCode, null);
    assert.equal(relocated.districtCode, 'fixture-district');
    const [saved] = await database`SELECT source_url, license, details, google_place_id, google_recheck_key
      FROM shop_directory_entries WHERE source_id=${shopId}`;
    assert.equal(saved?.source_url, shopSource);
    assert.equal(saved?.license, 'ODbL-1.0');
    assert.equal(saved?.details.englishName, 'English shop name');
    assert.equal(saved?.details.sourceUpdatedAt, '2026-12-30T00:00:00Z');
    assert.equal('phone' in saved?.details, false);
    assert.equal(saved?.google_place_id, null);
    assert.equal(saved?.google_recheck_key, null);
    const shopResult = await listDirectoryListings('shop', directoryListingFilters.parse({
      q: actor, district: 'Pondicherry', category: 'textiles', visibility: 'visible',
    }));
    assert.equal(shopResult.total, 1);
    assert.equal(shopResult.entries[0]?.id, shopId);
    const idSearch = await listDirectoryListings('shop', directoryListingFilters.parse({ q: shopId }));
    assert.equal(idSearch.entries[0]?.id, shopId);
    const updatedProduct = { ...product, price: { ...product.price, paise: 69000 } };
    const merchantEdit = await updateDirectoryListing('shop', shopId, actor,
      directoryListingPatchSchema.parse({ version: relocated.version, merchantProducts: [updatedProduct] }));
    assert.deepEqual(merchantEdit.merchantProducts, [updatedProduct]);
    assert.equal(merchantEdit.sourceUrl, shopSource);

    const serviceInput = directoryListingCreateSchema.parse({
      sourceId: serviceId, name: 'Managed service ' + actor, category: 'Doctors', district: 'Mahe',
      sourceName: 'Provider submission', sourceUrl: 'https://provider.example/' + actor, license: 'Permission to list',
      sourceLinks: ['https://provider.example/reference'], serviceCategoryIds: ['tree:health', 'health.doctors'],
      serviceDetails: { recordType: 'service_provider', retrievedAt: '2026-12-29T00:00:00Z',
        availability: 'unknown', classificationEvidence: { source: 'Provider statement' } },
    });
    const service = await createDirectoryListing('service', actor, serviceInput);
    assert.equal(service.latitude, null);
    assert.equal(service.visible, false);
    const serviceOptions = await directoryManagementOptions('service');
    assert.ok(serviceOptions.districts.includes('Mahe'));
    assert.ok(serviceOptions.categories.some(category => category.value === 'tree:health' && category.label));
    assert.ok(serviceOptions.categories.some(category => category.value === 'health.doctors' && category.label));
    await assert.rejects(updateDirectoryListing('service', serviceId, actor, directoryListingPatchSchema.parse({
      version: service.version, serviceCategoryIds: ['invalid-category'],
    })), { code: 'unknown_service_category' });
    const publishedService = await updateDirectoryListing('service', serviceId, actor, directoryListingPatchSchema.parse({
      version: service.version, serviceCategoryIds: ['health.doctors'], visible: true, website: 'https://provider.example/',
    }));
    assert.deepEqual(publishedService.serviceCategoryIds, ['health.doctors']);
    assert.equal(publishedService.visible, true);
    const serviceResult = await listDirectoryListings('service', directoryListingFilters.parse({
      q: actor, district: 'Mahe', category: 'health.doctors', visibility: 'visible',
    }));
    assert.equal(serviceResult.entries[0]?.id, serviceId);
    const [storedService] = await database`SELECT details, source_links FROM local_directory_listings WHERE id=${serviceId}`;
    assert.equal(storedService?.details.classificationEvidence.source, 'Provider statement');
    assert.deepEqual(storedService?.source_links, ['https://provider.example/reference']);
    const [audit] = await database`SELECT count(*)::int AS total FROM audit_logs WHERE actor_id=${actor}`;
    assert.equal(audit?.total, 6);
  } finally {
    await database`DELETE FROM audit_logs WHERE actor_id=${actor}`;
    await database`DELETE FROM shop_directory_entries WHERE source_id=${shopId}`;
    await database`DELETE FROM local_directory_listings WHERE id=${serviceId}`;
    await database.end();
  }
});
