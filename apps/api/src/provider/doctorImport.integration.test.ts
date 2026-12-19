import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.DOCTOR_IMPORT_TEST_DATABASE_URL;
test('doctor imports preserve identities, audit results and review ambiguous matches', { skip: !url }, async () => {
  if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname) ||
      !/^\/doctor_import_test(?:_\d+)?$/.test(new URL(url).pathname)) {
    throw new Error('Use a disposable local doctor_import_test database.');
  }
  process.env.DATABASE_URL = url;
  const { sql } = await import('../db/client.js');
  const { applyDiscoverySchema } = await import('../db/discoverySchema.js');
  const { candidateQueue } = await import('../discovery/coverage.js');
  const {
    doctorImportDuplicates, doctorImportProvenance, doctorImportRun, enqueueDoctorImport,
    resolveDoctorDuplicate,
  } = await import('../discovery/doctorImport.js');
  try {
    await sql.unsafe(`
      CREATE TABLE media_assets(id uuid PRIMARY KEY, created_by uuid, storage_key text, original_filename text,
        kind text,mime_type text,access_level text,processing_status text,moderation_status text,archived_at timestamptz,deleted_at timestamptz);
      CREATE TABLE service_categories(id text PRIMARY KEY);
      INSERT INTO service_categories VALUES ('health.doctors');
      CREATE TABLE providers(id uuid PRIMARY KEY, public_profile jsonb);
      CREATE TABLE provider_service_offerings(provider_id uuid,category_id text);
      CREATE TABLE audit_logs(actor_id uuid,action text,entity_type text,entity_id text,metadata jsonb);
    `).simple();
    await applyDiscoverySchema();
    const scope = { city: 'Puducherry', areaId: 'py-pdy-city', prompt: '' };
    const actor = 'fb08fab9-21d4-4c6e-ae76-273f028b960f';
    const doctor = { fullName: 'Dr. Raj Kumar', specialty: 'Orthopedics', address: '5 Test Road',
      registrationNumber: 'T104557', registrationCouncil: 'TNMC', mobile: '9876500011' };
    async function submit(sourceId: string, records: unknown[]) {
      const { id } = await enqueueDoctorImport({ ...scope, sourceId, records }, actor);
      for (let attempt = 0; attempt < 100; attempt++) {
        const state = await doctorImportRun(id, 0);
        if (state.status === 'completed') return state;
        if (state.status === 'failed') assert.fail(String(state.error));
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('Import did not finish');
    }
    const initial = await submit('admin', [{ ...doctor, sourceRef: 'admin-01' }, { fullName: ' ' }]);
    assert.equal(initial.created, 1, JSON.stringify(initial.items));
    assert.equal(initial.invalid, 1);
    const id = initial.items[0].doctorId as string;
    const second = await submit('backend', [{ ...doctor, sourceRef: 'backend-01', fullName: 'Raj Kumar',
      address: 'New street', qualification: 'MBBS' }]);
    assert.equal(second.updated, 1, JSON.stringify(second.items));
    assert.equal(second.items[0].doctorId, id);
    const same = await submit('backend', [{ ...doctor, sourceRef: 'backend-01', fullName: 'Raj Kumar',
      address: 'New street', qualification: 'MBBS' }]);
    assert.equal(same.unchanged, 1);
    const explicit = await submit('admin', [{ fullName: doctor.fullName, doctorId: id, address: '7 Updated Road' }]);
    assert.equal(explicit.updated, 1);
    const [profile] = await candidateQueue(0, undefined, undefined, { search: id });
    assert.equal(profile.address, '7 Updated Road');
    assert.equal(profile.sourced_qualification, 'MBBS');
    const possible = await submit('backend', [{ fullName: 'Dr. R. Kumar', sourceRef: 'backend-02',
      specialty: 'Ortho', mobile: doctor.mobile }]);
    assert.equal(possible.possibleDuplicates, 1);
    const queue = await doctorImportDuplicates(0);
    assert.equal(queue.data.length, 1);
    await resolveDoctorDuplicate(queue.data[0].id as string, { action: 'link', doctorId: id }, actor);
    const reviewed = await doctorImportRun(possible.id as string, 0);
    assert.equal(reviewed.items[0].reviewResolution, 'link');
    assert.equal(reviewed.items[0].doctorId, id);
    const provenance = await doctorImportProvenance(id);
    assert.equal(provenance.sources.length, 4);
    const sharedClinic = { fullName: 'Different practitioner', sourceRef: 'backend-03', mobile: doctor.mobile };
    const flagged = await submit('backend', [sharedClinic]);
    assert.equal(flagged.possibleDuplicates, 1);
    const ambiguous = await doctorImportDuplicates(0);
    await resolveDoctorDuplicate(ambiguous.data[0].id as string, { action: 'dismiss' }, actor);
    const dismissed = await submit('backend', [sharedClinic]);
    assert.equal(dismissed.unchanged, 1);
    assert.equal(dismissed.items[0].reviewResolution, 'dismiss');
    await assert.rejects(enqueueDoctorImport({ ...scope, sourceId: 'google' }, actor), /enabled import source/);
    const [counts] = await sql`SELECT
      (SELECT count(*)::int FROM provider_candidates) AS doctors,
      (SELECT count(*)::int FROM doctor_import_runs WHERE queued_records IS NOT NULL) AS retained_payloads,
      (SELECT count(*)::int FROM doctor_import_duplicates WHERE record IS NOT NULL) AS retained_duplicate_payloads`;
    assert.deepEqual(counts, { doctors: 1, retained_payloads: 0, retained_duplicate_payloads: 0 });
  } finally {
    await sql.end({ timeout: 2 });
  }
});
