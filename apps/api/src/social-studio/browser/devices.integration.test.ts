import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const database = process.env.TEST_DATABASE_URL;
test('browser pairing is one-use, business scoped and revocable', { skip: !database }, async () => {
  process.env.DATABASE_URL = database;
  const { sql } = await import('../../db/client.js');
  const { newPairing, pairDevice, verifyDevice, listDevices, unpairDevice } = await import('./devices.js');
  const user = randomUUID(), business = randomUUID(), other = randomUUID(), session = randomUUID();
  try {
    await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${user},${user},'Browser test')`;
    await sql`INSERT INTO mobile_auth_sessions(id,user_id,expires_at) VALUES (${session},${user},now()+interval '1 hour')`;
    await sql`INSERT INTO providers(id,mobile_user_id,name,status) VALUES (${business},${user},'Browser test','active'),(${other},${user},'Other','active')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES (${business},${user},'owner')`;
    const { code } = await newPairing(business, user, session);
    const [a,b] = await Promise.allSettled([pairDevice(code, 'Desktop A'),pairDevice(code, 'Desktop B')]);
    const successes = [a,b].filter((item) => item.status === 'fulfilled');
    assert.equal(successes.length, 1);
    const device = (successes[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof pairDevice>>>).value;
    assert.equal((await verifyDevice(device.token)).businessId, business);
    assert.equal((await listDevices(other)).length, 0);
    await unpairDevice(other, device.id);
    assert.equal((await verifyDevice(device.token)).id, device.id);
    await unpairDevice(business, device.id);
    await assert.rejects(() => verifyDevice(device.token));
  } finally {
    await sql`DELETE FROM providers WHERE id IN (${business},${other})`;
    await sql`DELETE FROM mobile_users WHERE id=${user}`;
    await sql.end({ timeout: 5 });
  }
});
