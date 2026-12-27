import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const forbidden = () => new ApiError(403, 'forbidden', 'Browser agent access is unavailable.');

export async function newPairing(business: string, user: string, session: string) {
  const code = secret();
  await sql`INSERT INTO studio_browser_pairings(token_hash,business_id,user_id,session_id,expires_at)
    VALUES (${digest(code)},${business},${user},${session},now()+interval '5 minutes')`;
  return { code, expiresInSeconds: 300 };
}

export async function pairDevice(code: string, name: string) {
  const token = secret();
  const id = randomUUID();
  return sql.begin(async (tx) => {
    const [pair] = await tx`DELETE FROM studio_browser_pairings p USING mobile_auth_sessions s, mobile_users u,
      provider_memberships m, providers b WHERE p.token_hash=${digest(code)} AND p.expires_at>now()
      AND s.id=p.session_id AND s.user_id=p.user_id AND s.revoked_at IS NULL AND s.expires_at>now()
      AND u.id=p.user_id AND u.is_active AND m.provider_id=p.business_id AND m.mobile_user_id=p.user_id
      AND m.role IN ('owner','admin') AND b.id=p.business_id AND b.status='active'
      RETURNING p.business_id,p.user_id`;
    if (!pair) throw new ApiError(401, 'pair_expired', 'Pairing code is invalid or expired.');
    await tx`INSERT INTO studio_browser_devices(id,business_id,user_id,name,token_hash)
      VALUES (${id},${pair.business_id},${pair.user_id},${name},${digest(token)})`;
    return { id, businessId: String(pair.business_id), token };
  });
}

export async function verifyDevice(token: string) {
  const [device] = await sql`SELECT id,business_id,user_id FROM studio_browser_devices
    WHERE token_hash=${digest(token)} AND revoked_at IS NULL`;
  if (!device) throw forbidden();
  try {
    const { role } = await resolveOwnedPublisher(String(device.user_id), { type: 'business', id: String(device.business_id) });
    if (role !== 'owner' && role !== 'admin') throw forbidden();
  } catch { throw forbidden(); }
  const [active] = await sql`UPDATE studio_browser_devices SET last_seen_at=now()
    WHERE id=${device.id} AND revoked_at IS NULL RETURNING id,business_id`;
  if (!active) throw forbidden();
  return { id: String(active.id), businessId: String(active.business_id) };
}

export async function listDevices(business: string) {
  return sql`SELECT id,name,created_at AS "createdAt",last_seen_at AS "lastSeenAt",revoked_at AS "revokedAt",
    (resume_capable AND resume_seen_at>now()-interval '90 seconds') AS "resumeSupported"
    FROM studio_browser_devices WHERE business_id=${business} AND revoked_at IS NULL ORDER BY created_at DESC`;
}

export async function reportResumeCapability(business:string,id:string,supported:boolean) {
  await sql`UPDATE studio_browser_devices SET resume_capable=${supported},resume_seen_at=now()
    WHERE id=${id} AND business_id=${business} AND revoked_at IS NULL`;
}

export async function unpairDevice(business: string, id: string) {
  await sql`UPDATE studio_browser_devices SET revoked_at=coalesce(revoked_at,now())
    WHERE business_id=${business} AND id=${id}`;
}
