import { createMiddleware } from 'hono/factory';
import { ROLE_PERMISSIONS, type Permission, type Role } from '@anticlock/contracts';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { userRoles, users } from '../db/schema.js';
import { verifyToken, type AuthClaims } from '../lib/auth.js';
import { MobileSessionLookupError } from '../lib/mobileSessions.js';
import type { RequestLoggerEnv } from './requestLogger.js';

export type AppEnv = RequestLoggerEnv & {
  Variables: {
    auth: AuthClaims;
    requestId: string;
  };
};

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader
    .split(';')
    .map(p => p.trim())
    .find(p => p.startsWith('anticlock_session='));
  return match ? decodeURIComponent(match.slice('anticlock_session='.length)) : null;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('auth')) return next();
  const header = c.req.header('authorization');
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const token = bearer ?? readSessionCookie(c.req.header('cookie'));
  if (!token) {
    return c.json({ error: { code: 'unauthorized', message: 'Missing token' } }, 401);
  }
  try {
    const claims = await verifyToken(token);
    if (claims.studioOnly && !/^\/(?:v1\/(?:social-studio|social-inbox)(?:\/|$)|auth\/mobile\/logout$)/.test(c.req.path)) {
      return c.json({ error: { code: 'forbidden', message: 'Studio session required.' } }, 403);
    }
    c.set('auth', claims);
  } catch (error) {
    if (error instanceof MobileSessionLookupError) {
      return c.json({ error: { code: 'session_unavailable', message: 'Could not verify session. Please retry.' } }, 503);
    }
    return c.json({ error: { code: 'unauthorized', message: 'Invalid token' } }, 401);
  }
  await next();
});

export const requireAdminSession = createMiddleware<AppEnv>(async (c, next) => {
  const auth = c.get('auth');
  if (auth?.kind !== 'admin') {
    return c.json({ error: { code: 'forbidden', message: 'Admin session required' } }, 403);
  }

  const rows = await db.select({
    email: users.email,
    name: users.name,
    role: userRoles.roleId,
  }).from(users)
    .leftJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(users.id, auth.sub), eq(users.isActive, true)));
  const account = rows[0];
  if (!account) {
    return c.json({ error: { code: 'unauthorized', message: 'Admin account is inactive' } }, 401);
  }

  const roles = rows.flatMap(row => row.role ? [row.role as Role] : []);
  c.set('auth', {
    ...auth,
    email: account.email,
    name: account.name,
    roles,
    permissions: [...new Set(roles.flatMap(role => ROLE_PERMISSIONS[role] ?? []))],
  });
  await next();
});

/** Public routes may use viewer safety filters when a valid session is sent. */
export const optionalAuth = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header('authorization');
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const token = bearer ?? readSessionCookie(c.req.header('cookie'));
  if (!token) {
    await next();
    return;
  }
  try {
    c.set('auth', await verifyToken(token));
  } catch (error) {
    if (error instanceof MobileSessionLookupError) {
      return c.json({ error: { code: 'session_unavailable', message: 'Could not verify session. Please retry.' } }, 503);
    }
    return c.json({ error: { code: 'unauthorized', message: 'Invalid token' } }, 401);
  }
  await next();
});

export function requirePermission(...needed: Permission[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const auth = c.get('auth');
    if (!auth) {
      return c.json({ error: { code: 'unauthorized', message: 'Missing auth' } }, 401);
    }
    const ok = needed.every(p => auth.permissions.includes(p));
    if (!ok) {
      return c.json(
        { error: { code: 'forbidden', message: 'Insufficient permissions' } },
        403,
      );
    }
    await next();
  });
}
