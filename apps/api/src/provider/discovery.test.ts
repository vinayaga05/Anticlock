import { changeProfileMedia, profileFile } from '../discovery/profileMedia.js';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { indexOfferings } from '../discovery/embeddings.js';
import { searchProviders, searchRequest } from '../discovery/search.js';
import { db } from '../db/client.js';
import {
  candidateQueue,
  candidateCounts,
  decideCandidate,
  importCandidates,
  importRequest,
  planTasks,
  type Query,
} from '../discovery/coverage.js';

const actor = '10000000-0000-4000-8000-000000000001';
const batch = {
  categoryId: 'health.doctors',
  sourceKind: 'partner',
  source: 'Test association',
  permissionRef: 'test-only',
  observedAt: '2026-01-01T00:00:00Z',
  records: [
    {
      areaId: 'py-pdy-ward-01',
      name: 'Example Clinic',
      sourceRef: '1',
      address: '1 Example Street',
      phone: '+91 9000000000',
    },
  ],
};
it('rejects missing provenance, unknown fields, invalid PINs and partial points', () => {
  for (const edit of [{ source: 'Google Maps' }, { permissionRef: '' }, { sourceKind: 'scrape' }]) {
    assert.equal(importRequest.safeParse({ ...batch, ...edit }).success, false);
  }
  for (const edit of [
    { pincode: '123' },
    { latitude: 12 },
    { status: 'approved' },
    { website: 'javascript:invalid' },
  ]) {
    assert.equal(
      importRequest.safeParse({
        ...batch,
        records: [{ ...batch.records[0], ...edit }],
      }).success,
      false
    );
  }
});

const modules = process.env.DISCOVERY_TEST_MODULES;
it(
  'runs coverage, candidate and hybrid search workflows on isolated PostgreSQL',
  { skip: !modules },
  async (t) => {
    const [{ PGlite }, { postgis }, { vector }] = await Promise.all(
      ['pglite', 'pglite-postgis', 'pglite-pgvector'].map(
        (pkg) => import(`${modules}/@electric-sql/${pkg}/dist/index.js`)
      )
    );
    const engine = new PGlite({ extensions: { postgis, vector } });
    const dialect = new PgDialect();
    const run: Query = async (statement) => {
      const { sql: text, params } = dialect.sqlToQuery(statement);
      return (await engine.query(text, params)).rows;
    };
    const migrate = async (file: string) =>
      engine.exec(await readFile(new URL(`../db/migrations/${file}.sql`, import.meta.url), 'utf8'));
    try {
      await engine.exec(`
      CREATE TABLE media_assets(id uuid PRIMARY KEY, created_by uuid, storage_key text, bucket text,
        original_filename text,byte_size int,kind text,mime_type text,access_level text DEFAULT 'private',
        processing_status text DEFAULT 'ready',moderation_status text DEFAULT 'approved',
        archived_at timestamptz,deleted_at timestamptz);
      CREATE TABLE service_trees(id text PRIMARY KEY,status text);
      CREATE TABLE service_categories(id text PRIMARY KEY,name text,tree_id text,status text,parent_id text,action_type text);
      CREATE TABLE providers(id uuid PRIMARY KEY, name text, mobile_user_id uuid, source_application_id uuid,
        status text, listing_review_status text, is_private boolean DEFAULT false, public_profile jsonb,
        provider_kind text DEFAULT 'business', business_type text DEFAULT 'SERVICE_PROVIDER',created_at timestamptz DEFAULT now());
      CREATE TABLE provider_service_offerings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), category_id text,
        provider_id uuid,metadata jsonb,pricing_starts_at int);
      INSERT INTO service_trees VALUES ('health','published');
      INSERT INTO service_categories VALUES ('health.doctors','Hospital & Doctors','health','published',NULL,'appointment');
    `);
      await migrate('provider-discovery');
      await migrate('doctor-import');
      await engine.exec(
        "UPDATE discovery_areas SET aliases='{Edited}',latitude=11.93,longitude=79.83,radius_m=1000,geometry_source='test' WHERE id='py-pdy-ward-01'"
      );
      await migrate('provider-discovery');
      assert.equal((await run(sql`SELECT * FROM discovery_areas WHERE kind='ward'`)).length, 33);
      assert.deepEqual(
        (await run(sql`SELECT aliases FROM discovery_areas WHERE id='py-pdy-ward-01'`))[0].aliases,
        ['Edited']
      );
      assert.equal((await planTasks({ categoryId: batch.categoryId }, actor, run)).created, 330);
      assert.equal((await planTasks({ categoryId: batch.categoryId }, actor, run)).created, 0);
      const input = importRequest.parse(batch);
      await assert.rejects(
        importCandidates(
          {
            ...input,
            records: [...input.records, { ...input.records[0], sourceRef: '2', areaId: 'missing' }],
          },
          actor,
          run
        )
      );
      assert.deepEqual(await candidateQueue(0, run), []);
      assert.equal((await importCandidates(input, actor, run)).inserted, 1);
      await importCandidates({ ...input, source: 'other partner' }, actor, run);
      const [row] = await candidateQueue(0, run);
      assert.deepEqual(row.profile_media, []);
      const video = crypto.randomUUID();
      const image = crypto.randomUUID();
      const second = crypto.randomUUID();
      for (const asset of [video, image, second]) {
        const key = 'private/discovery-' + row.id + '/' + asset + '/original';
        await run(sql`INSERT INTO media_assets(id, created_by,storage_key,kind,mime_type)
          VALUES (${asset}, ${actor}, ${key}, ${asset === video ? 'video' : 'image'},
            ${asset === video ? 'video/mp4' : 'image/png'})`);
      }
      const select = (asset: string) => changeProfileMedia(run, row.id, asset, actor, false);
      await assert.rejects(changeProfileMedia(run, row.id, video, crypto.randomUUID(), false));
      await assert.rejects(changeProfileMedia(run, row.possible[0].id, video, actor, false));
      await select(video);
      await select(image);
      await select(second);
      const ordered = await select(image);
      const gallery = async () =>
        (await candidateQueue(0, run)).find((item) => item.id === row.id)!.profile_media;
      assert.deepEqual(await gallery(), ordered);
      assert.deepEqual(
        (await gallery()).map((asset: { id: string }) => asset.id),
        [video, image, second]
      );
      assert.equal((await profileFile(run, row.id, video)).mime_type, 'video/mp4');
      await assert.rejects(profileFile(run, row.possible[0].id, video));
      await run(sql`UPDATE media_assets SET moderation_status='rejected' WHERE id=${video}`);
      await assert.rejects(profileFile(run, row.id, video));
      await assert.rejects(select(video));
      assert.equal((await gallery())[0].id, image);
      await changeProfileMedia(run, row.id, image, actor, true);
      assert.equal((await gallery())[0].id, second);
      await run(sql`UPDATE media_assets SET archived_at=now() WHERE id=${second}`);
      assert.deepEqual(await gallery(), []);
      assert.equal(row.possible[0].reason, 'name and contact/address');
      assert.equal((await candidateQueue(0, run, 'candidate', { search: 'Example' })).length, 2);
      assert.equal((await candidateQueue(0, run, 'candidate', { search: '%' })).length, 0);
      assert.equal((await candidateQueue(0, run, 'candidate', { search: '_' })).length, 0);
      assert.equal(
        (
          await candidateQueue(0, run, 'candidate', {
            areaId: 'py-pdy-ward-02',
          })
        ).length,
        0
      );
      assert.equal((await candidateQueue(0, run, 'candidate', { categoryId: 'other' })).length, 0);
      assert.equal(
        (await candidateQueue(0, run, 'candidate', { source: 'other partner' })).length,
        1
      );
      assert.equal((await candidateCounts({ search: 'nonexistent' }, run)).total, 0);
      assert.deepEqual(await candidateCounts({}, run), {
        total: 2,
        candidate: 2,
        shortlisted: 0,
        rejected: 0,
      });
      const review = () =>
        decideCandidate(row.id, { status: 'rejected', reason: 'duplicate' }, actor, run);
      await review();
      assert.deepEqual(await candidateCounts({}, run), {
        total: 2,
        candidate: 1,
        shortlisted: 0,
        rejected: 1,
      });
      await assert.rejects(review(), /Refresh/);
      assert.equal((await importCandidates(input, actor, run)).skipped, 1);
      assert.equal((await candidateQueue(0, run)).length, 1);
      assert.equal((await candidateQueue(0, run, 'rejected'))[0].decision_reason, 'duplicate');
      assert.equal((await run(sql`SELECT * FROM providers`)).length, 0);
      // Search all records before the page limit, including combined filters.
      const paginated = importRequest.parse({
        ...batch,
        source: 'pagination fixture',
        records: Array.from({ length: 30 }, (_, index) => ({
          sourceRef: 'page-' + index,
          areaId: 'py-pdy-ward-02',
          name:
            index === 29
              ? 'Z Last Needle Clinic'
              : 'Fixture Clinic ' + String(index).padStart(2, '0'),
          address: '123 Test Street',
        })),
      });
      await importCandidates(paginated, actor, run);
      const sourceFilter = { source: 'pagination fixture' };
      const firstPage = (await candidateQueue(0, run, 'candidate', sourceFilter)).slice(0, 25);
      const secondPage = await candidateQueue(25, run, 'candidate', sourceFilter);
      assert.equal(firstPage.length, 25);
      assert.equal(secondPage.length, 5);
      assert.equal(new Set([...firstPage, ...secondPage].map((r) => r.id)).size, 30);
      const filters = {
        ...sourceFilter,
        areaId: 'py-pdy-ward-02',
        categoryId: 'health.doctors',
        search: 'last needle',
      };
      assert.equal(
        (await candidateQueue(0, run, 'candidate', filters))[0].name,
        'Z Last Needle Clinic'
      );
      assert.equal((await candidateCounts(filters, run)).candidate, 1);
      assert.equal(
        (await candidateQueue(0, run, 'candidate', { search: "' OR true --" })).length,
        0
      );
      await run(sql`DELETE FROM provider_candidates WHERE source='pagination fixture'`);
      await engine.exec(`
      ALTER TABLE service_trees ADD COLUMN name text DEFAULT 'Health';
      ALTER TABLE service_categories ADD COLUMN search_vector tsvector;
      CREATE TABLE mobile_users(id uuid PRIMARY KEY, is_active boolean DEFAULT true);
      CREATE TABLE provider_applications(id uuid PRIMARY KEY, mobile_user_id uuid, business_type text DEFAULT 'SERVICE_PROVIDER',
        status text DEFAULT 'approved',publication_visibility text DEFAULT 'public',submission_source text DEFAULT 'direct',publication_amount_paise int DEFAULT 100);
      CREATE TABLE business_reviews(provider_id uuid,rating int);
      CREATE TABLE mobile_user_blocks(blocker_mobile_user_id uuid,blocked_mobile_user_id uuid,blocked_provider_id uuid);
      CREATE TABLE profile_blocks(blocker_profile_id uuid,blocker_profile_type text,blocked_profile_id uuid,blocked_profile_type text);
      INSERT INTO mobile_users(id) VALUES ('${actor}');
      INSERT INTO provider_applications(id,mobile_user_id) VALUES ('${actor}','${actor}');
      INSERT INTO providers(id,name,mobile_user_id,source_application_id,status,listing_review_status,public_profile)
      SELECT gen_random_uuid(),label,'${actor}','${actor}','active','approved',
        jsonb_build_object('common',jsonb_build_object(
          'location',jsonb_build_object('latitude',lat,'longitude',79.83,'city','Pondicherry','area','White Town',
            'pincode',pin,'pinConfirmed',true,'serviceRadiusKm',1),
          'profile',jsonb_build_object('description',label),
          'availability',jsonb_build_object('workingDays',ARRAY['Monday'],'openingTime','09:00','closingTime','18:00'),
          'services',jsonb_build_object('atLocation',true,'homeVisit',true)))
      FROM (VALUES ('Near',11.931,'605001'),('Child clinic',11.95,'605001'),('Far',12.3,'605002'),
        ('Private',11.93,'605001'),('Seller',11.93,'605001'),('Blocked',11.93,'605001')) v(label,lat,pin);
      UPDATE providers SET is_private=true WHERE name='Private';
      UPDATE providers SET business_type='ECOMMERCE_SELLER' WHERE name='Seller';
      INSERT INTO mobile_user_blocks(blocker_mobile_user_id,blocked_provider_id) SELECT '${actor}',id FROM providers WHERE name='Blocked';
      INSERT INTO business_reviews SELECT id,5 FROM providers WHERE name='Child clinic';
      INSERT INTO provider_service_offerings(category_id,provider_id,pricing_starts_at)
        SELECT 'health.doctors',id,CASE WHEN name='Near' THEN 100 ELSE 500 END FROM providers;
    `);
      const embedder = {
        model: 'test-v1',
        embed: async (text: string) => (/Child clinic|குழந்தை/.test(text) ? [1, 0] : [0, 1]),
      };
      const find = (filters: Record<string, unknown>, model = embedder) =>
        searchProviders(
          searchRequest.parse({
            categoryId: 'health.doctors',
            ...filters,
          }),
          actor,
          run,
          model,
          new Date('2026-01-05T05:00:00Z')
        );
      const nearby = {
        position: { latitude: 11.93, longitude: 79.83 },
        radiusKm: 5,
      };
      const names = async (filters: Record<string, unknown>) =>
        (await find(filters)).data.map((p) => p.name);
      assert.deepEqual(await names(nearby), ['Near', 'Child clinic']);
      await engine.exec('CREATE EXTENSION postgis; CREATE EXTENSION vector;');
      for (const file of ['discovery-postgis', 'discovery-vector']) {
        await migrate(file);
        await migrate(file);
      }
      assert.ok((await run(sql`SELECT * FROM discovery_grid`)).length >= 4);
      assert.deepEqual(
        await names({
          ...nearby,
          areaLabel: 'Ville Blanche, Puducherry',
          openNow: true,
        }),
        ['Near', 'Child clinic']
      );
      assert.deepEqual(await names({ pincode: '605002' }), ['Far']);
      assert.deepEqual(await names({ ...nearby, pincode: '605002' }), []);
      assert.deepEqual(await names({ ...nearby, mode: 'home' }), ['Near']);
      assert.deepEqual(await names({ ...nearby, maxPrice: 150 }), ['Near']);
      assert.deepEqual(await names({ ...nearby, minRating: 4 }), ['Child clinic']);
      // Run the actual HTTP and tool handlers against the same private test database.
      t.mock.method(db, 'execute', run);
      const { marketplaceRoutes } = await import('../routes/provider.js');
      const { discoveryAdminRoutes } = await import('../routes/provider-discovery.js');
      const { signToken } = await import('../lib/auth.js');
      const { toolExecutionService } = await import('../assistant/ToolExecutionService.js');
      const auth = {
        kind: 'mobile' as const,
        sub: actor,
        name: 'Test',
        email: '',
        roles: [],
        permissions: [],
      };
      const headers = {
        authorization: 'Bearer ' + (await signToken(auth)),
        'content-type': 'application/json',
      };
      assert.equal((await discoveryAdminRoutes.request('/candidates')).status, 401);
      assert.equal((await discoveryAdminRoutes.request('/candidates', { headers })).status, 403);
      const { mediaService } = await import('../media/MediaService.js');
      const adminHeaders = {
        authorization: 'Bearer ' + (await signToken({ ...auth, kind: 'admin' })),
      };
      assert.equal((await discoveryAdminRoutes.request('/media-metrics')).status, 401);
      assert.equal((await discoveryAdminRoutes.request('/media-metrics', { headers })).status, 403);
      const mediaPath = '/candidates/' + row.id + '/media/' + image;
      const requestMedia = (method: string) =>
        discoveryAdminRoutes.request(mediaPath, { method, headers: adminHeaders });
      let role = 'content';
      const account = t.mock.method(db, 'select', () => ({
        from: () => ({
          leftJoin: () => ({ where: async () => [{ role, name: 'Tester', email: '' }] }),
        }),
      }));
      const file = t.mock.method(mediaService, 'getFileBuffer', async () => Buffer.from('fixture'));
      assert.equal((await requestMedia('PUT')).status, 403);
      role = 'ops';
      assert.equal((await requestMedia('PUT')).status, 200);
      const download = await requestMedia('GET');
      assert.equal(download.status, 200);
      assert.equal(download.headers.get('content-type'), 'image/png');
      assert.equal(await download.text(), 'fixture');
      assert.equal((await requestMedia('DELETE')).status, 200);
      assert.equal((await requestMedia('GET')).status, 404);
      assert.equal(file.mock.callCount(), 1);
      file.mock.restore();
      await t.test(
        'gates live Google fallback, reuses only IDs, and backs off failed matches',
        async (sub) => {
          const path = '/candidates/' + row.id + '/google-photos';
          const load = (suffix = '') =>
            discoveryAdminRoutes.request(path + suffix, { headers: adminHeaders });
          const set = (automatic: boolean, refreshHours: number) =>
            discoveryAdminRoutes.request('/photo-settings', {
              method: 'PUT',
              headers: adminHeaders,
              body: JSON.stringify({ automatic, refreshHours, retryHours: 24 }),
            });
          const oldKey = process.env.GOOGLE_PLACES_API_KEY;
          const oldFlag = process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
          process.env.GOOGLE_PLACES_API_KEY = 'test-only';
          process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'false';
          sub.after(() => {
            if (oldKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
            else process.env.GOOGLE_PLACES_API_KEY = oldKey;
            if (oldFlag === undefined) delete process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED;
            else process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = oldFlag;
          });
          const place = {
            id: 'p1',
            displayName: { text: row.name },
            formattedAddress: row.address,
            photos: Array.from({ length: 6 }, (_, i) => ({
              name: 'places/p1/photos/private' + i,
              authorAttributions: [{ displayName: 'Photographer' }],
              googleMapsUri: 'https://maps.google.com/photo/' + i,
            })),
          };
          const calls: string[] = [];
          const google = sub.mock.method(globalThis, 'fetch', async (url: string) => {
            calls.push(url);
            if (url.includes('/media?'))
              return Response.json({ photoUri: 'https://lh3.googleusercontent.com/live' });
            return Response.json(url.includes('searchText') ? { places: [place] } : place);
          });
          assert.equal((await (await load()).json()).enabled, false);
          assert.equal((await set(false, 168)).status, 403);
          role = 'super_admin';
          process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED = 'true';
          assert.equal((await set(false, 168)).status, 200);
          assert.equal((await (await load()).json()).enabled, false);
          assert.equal(calls.length, 0);
          assert.equal((await set(true, 168)).status, 200);
          const first = await load();
          assert.match(first.headers.get('cache-control') ?? '', /no-store/);
          const result = await first.json();
          assert.equal(result.photos.length, 1);
          assert.equal(result.photos[0].authorAttributions[0].displayName, 'Photographer');
          assert.equal(result.photos[0].googleMapsUri, 'https://maps.google.com/photo/0');
          assert.doesNotMatch(JSON.stringify(result), /private0|test-only/);
          assert.equal(calls.length, 2);
          assert.match(calls[0], /searchText/);
          const [record] = await run(
            sql`SELECT * FROM discovery_place_lookup WHERE candidate_id=${row.id}`
          );
          assert.equal(record.place_id, 'p1');
          assert.doesNotMatch(JSON.stringify(record), /Photographer|private0|googleusercontent/);
          const { candidatePhotos } = await import('../discovery/photoLookup.js');
          await Promise.all([
            candidatePhotos(run, row.id, 'auto'),
            candidatePhotos(run, row.id, 'auto'),
          ]);
          assert.equal(calls.length, 4);
          assert.match(calls[2], /places\/p1$/);
          assert.equal((await (await load('?mode=gallery')).json()).photos.length, 6);
          assert.equal(calls.length, 11);
          await run(sql`UPDATE discovery_place_lookup SET checked_at=now()-interval '8 days'`);
          await load();
          assert.match(calls[11], /searchText/);
          await set(true, 0);
          place.displayName.text = 'Different clinic';
          assert.deepEqual((await (await load()).json()).photos, []);
          assert.match(calls[13], /searchText/);
          assert.equal((await (await load()).json()).deferred, true);
          assert.equal(calls.length, 14);
          place.displayName.text = row.name;
          const refreshed = await discoveryAdminRoutes.request(path + '/refresh', {
            method: 'POST',
            headers: adminHeaders,
          });
          assert.equal((await refreshed.json()).photos.length, 1);
          assert.equal(calls.length, 16);
          // Public fallback reuses the interval policy, but never a review candidate's ID or upload.
          const [publicRow] = await run(sql`SELECT id FROM providers WHERE name='Near'`);
          const { providerBusinessService } = await import('./ProviderBusinessService.js');
          const providerMock = sub.mock.method(
            providerBusinessService,
            'getMarketplacePlace',
            async (id: string) => {
              assert.equal(id, publicRow.id);
              return {
                id,
                name: 'Near',
                area: 'White Town',
                city: 'Pondicherry',
                pincode: '605001',
              };
            }
          );
          const mobileLookup = () =>
            marketplaceRoutes.request('/providers/' + publicRow.id + '/google-photo', { headers });
          await set(false, 168);
          assert.equal((await (await mobileLookup()).json()).photoUri, null);
          assert.equal(calls.length, 16);
          await set(true, 168);
          place.displayName.text = 'Near';
          place.formattedAddress = 'White Town, Pondicherry 605001';
          const mobile = await mobileLookup();
          assert.equal(mobile.status, 200);
          assert.match(mobile.headers.get('cache-control') ?? '', /no-store/);
          const mobileBody = await mobile.json();
          assert.equal(mobileBody.photoUri, 'https://lh3.googleusercontent.com/live');
          assert.equal(mobileBody.authorAttributions[0].displayName, 'Photographer');
          await mobileLookup();
          assert.match(calls[16], /searchText/);
          assert.match(calls[18], /places\/p1$/);
          assert.equal(calls.length, 20);
          const publicRecords = await run(sql`SELECT * FROM marketplace_place_lookup`);
          assert.equal(publicRecords[0].provider_id, publicRow.id);
          assert.doesNotMatch(
            JSON.stringify(publicRecords),
            /Photographer|private0|googleusercontent/
          );
          const stats = await (
            await discoveryAdminRoutes.request('/media-metrics', { headers: adminHeaders })
          ).json();
          assert.ok(
            stats.events.joined >= 1 && stats.events.deferred >= 1 && stats.events.idReused >= 1
          );
          assert.equal(
            stats.operations.reduce((sum: number, r: { requests: number }) => sum + r.requests, 0),
            calls.length
          );
          assert.doesNotMatch(
            JSON.stringify(stats),
            /googleusercontent|Photographer|private0|test-only/
          );
          providerMock.mock.restore();
          google.mock.restore();
        }
      );
      account.mock.restore();
      const post = (data: object) =>
        marketplaceRoutes.request('/providers/search', {
          method: 'POST',
          headers,
          body: JSON.stringify(data),
        });
      assert.equal((await post({ categoryId: 'health.doctors', radiusKm: 10 })).status, 400);
      const response = await post({
        categoryId: 'health.doctors',
        ...nearby,
        sort: 'closest',
      });
      assert.equal(response.status, 200);
      assert.deepEqual(
        (await response.json()).data.map((row: { name: string }) => row.name),
        ['Near', 'Child clinic']
      );
      const result = await toolExecutionService.execute(
        'search_service_providers',
        {
          service: 'doctor',
          areaLabel: '605001',
          maxPrice: 150,
          openResults: true,
        },
        auth,
        'conv',
        'Main',
        []
      );
      assert.equal(result.result.ok, true);
      if (result.result.ok) {
        assert.deepEqual(
          result.result.data.providers.map((p: { name: string }) => p.name),
          ['Near']
        );
        assert.doesNotMatch(
          JSON.stringify(result.result.data),
          /latitude|longitude|publicProfile|phone/
        );
        assert.equal(result.result.action?.type, 'open_search_results');
      }
      assert.equal((await indexOfferings(embedder, run)).indexed, 4);
      assert.equal((await indexOfferings(embedder, run)).indexed, 0);
      const intent = 'குழந்தை';
      assert.deepEqual(await names({ ...nearby, intent, limit: 1 }), ['Child clinic']);
      assert.deepEqual(await names({ ...nearby, intent, limit: 1, offset: 1 }), ['Near']);
      assert.deepEqual(await names({ ...nearby, intent, sort: 'closest' }), [
        'Near',
        'Child clinic',
      ]);
      const broken = await find(
        { ...nearby, intent, radiusKm: 1 },
        {
          ...embedder,
          embed: async () => {
            throw new Error('timeout');
          },
        }
      );
      assert.equal(broken.meta.semantic, false);
      assert.equal(broken.data.length, 1);
      await engine.exec("UPDATE providers SET name='Renamed' WHERE name='Child clinic'");
      assert.deepEqual(await names({ ...nearby, intent }), ['Near', 'Renamed']);
      await engine.exec(
        "UPDATE providers SET public_profile=jsonb_set(public_profile,'{common,location,pinConfirmed}','false') WHERE name='Near'"
      );
      assert.deepEqual(await names(nearby), ['Renamed']);
      await engine.exec("UPDATE service_categories SET status='draft'");
      assert.deepEqual(await names(nearby), []);
      await engine.exec("UPDATE service_categories SET status='published'");
      await engine.exec("UPDATE provider_applications SET publication_visibility='private'");
      assert.deepEqual(await names({ ...nearby, intent }), []);
      await indexOfferings(embedder, run);
      assert.deepEqual(await run(sql`SELECT * FROM discovery_embeddings`), []);
    } finally {
      await engine.close();
    }
  }
);
