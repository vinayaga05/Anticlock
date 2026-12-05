import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { it } from 'node:test';

const target = process.env.KNOCK_LIVE_ADMIN_TEST_DATABASE_URL?.trim();

it('gates Knock Live administration, audits moderation, and stops a broadcast idempotently', { skip: !target }, async t => {
  assert.ok(target);
  assert.match(new URL(target).hostname, /^(127\.0\.0\.1|localhost)$/, 'Use a disposable local database.');
  process.env.DATABASE_URL = target;

  const { Hono } = await import('hono');
  const { eq, inArray } = await import('drizzle-orm');
  const { db, sql } = await import('../db/client.js');
  const { liveComments, liveModerationEvents, liveParticipants, liveReports, liveSessions, liveSettings, liveSessionModerators, liveHostEligibility } = await import('../db/liveSchema.js');
  const { auditLogs, mobileUsers, roles, userRoles, users } = await import('../db/schema.js');
  const { liveProvider } = await import('../live/liveProvider.js');
  const { signToken } = await import('../lib/auth.js');
  const { ApiError } = await import('../lib/httpError.js');
  const { liveAdminRoutes } = await import('./admin-live.js');
  const app = new Hono().route('/admin/live', liveAdminRoutes);
  const stop = t.mock.method(liveProvider, 'end', async () => {});
  let providerReady = false;
  t.mock.method(liveProvider, 'assertCallTypePolicy', async () => {
    if (!providerReady) throw new ApiError(503, 'live_media_unavailable', 'Live video is unavailable right now.');
  });
  const slug = randomUUID().slice(0, 8);
  const profileName = `Producer ${slug}`;
  const [previous] = await db.select().from(liveSettings).where(eq(liveSettings.id, 'global'));

  async function request(path: string, status: number, method = 'GET', token?: string, body?: unknown) {
    const response = await app.request(`/admin/live${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${raw}`);
    return raw ? JSON.parse(raw) : undefined;
  }

  const adminIds: string[] = [];
  const mobileIds: string[] = [];
  try {
    const [admin, support] = await db.insert(users).values([
      { email: `producer-${slug}@example.test`, name: 'Live Admin', passwordHash: 'unused' },
      { email: `support-${slug}@example.test`, name: 'Live Support', passwordHash: 'unused' },
    ]).returning();
    adminIds.push(admin.id, support.id);
    await db.insert(roles).values([{ id: 'super_admin', name: 'Super Admin' }, { id: 'support', name: 'Support' }]).onConflictDoNothing();
    await db.insert(userRoles).values([{ userId: admin.id, roleId: 'super_admin' }, { userId: support.id, roleId: 'support' }]);
    const adminToken = await signToken({ sub: admin.id, name: admin.name, email: admin.email, roles: ['super_admin'], kind: 'admin' });
    const supportToken = await signToken({ sub: support.id, name: support.name, email: support.email, roles: ['support'], kind: 'admin' });

    const [host, viewer] = await db.insert(mobileUsers).values([
      { phone: `+9198${randomInt(10000000, 100000000)}`, displayName: profileName, handle: `producer_${slug}` },
      { phone: `+9199${randomInt(10000000, 100000000)}`, displayName: `Viewer ${slug}` },
    ]).returning();
    mobileIds.push(host.id, viewer.id);
    const mobileToken = await signToken({ sub: host.id, name: host.displayName, email: '', kind: 'mobile', roles: [], permissions: ['moderation.act', 'settings.write'] });

    await db.delete(liveSettings).where(eq(liveSettings.id, 'global'));
    await request('/settings', 401);
    await request('/settings', 403, 'GET', mobileToken);
    await request('/settings', 403, 'PATCH', supportToken, { viewerCapacity: 50 });
    await request('/settings', 409, 'PATCH', adminToken, { enabled: true });
    await request('/settings', 200, 'PATCH', adminToken, { viewerCapacity: 10, reconnectGraceSeconds: 45 });
    await request('/settings', 503, 'PATCH', adminToken, { enabled: true });
    assert.equal((await request('/settings', 200, 'GET', adminToken)).data.enabled, false);
    providerReady = true;
    assert.equal((await request('/settings', 200, 'PATCH', adminToken, { enabled: true })).data.enabled, true);

    const profiles = await request(`/eligibility?profileType=personal&status=all&q=@producer_${slug}`, 200, 'GET', adminToken);
    assert.deepEqual(profiles.data.map((row: { id: string }) => row.id), [host.id]);
    const approvalPath = `/eligibility/personal/${host.id}`;
    await request(approvalPath, 403, 'PUT', supportToken, { approved: true });
    await request(approvalPath, 200, 'PUT', adminToken, { approved: true });
    await request(approvalPath, 200, 'PUT', adminToken, { approved: true });
    assert.equal((await db.select().from(auditLogs).where(eq(auditLogs.entityId, host.id))).length, 1);

    const [session] = await db.insert(liveSessions).values({
      title: 'Live Admin fixture', clientRequestId: randomUUID(), hostUserId: host.id,
      hostProfileId: host.id, hostProfileType: 'personal', audience: 'public',
      status: 'live', startedAt: new Date(), peakViewerCount: 1,
    }).returning();
    await db.insert(liveParticipants).values({
      sessionId: session.id, userId: viewer.id, profileType: 'personal', profileId: viewer.id,
      firstJoinedAt: new Date(), leaseExpiresAt: new Date(Date.now() + 120_000),
    });
    const sessions = await request('/sessions', 200, 'GET', supportToken);
    const active = sessions.data.find((row: { id: string }) => row.id === session.id);
    assert.equal(active.hostName, profileName);
    assert.equal(active.viewerCount, 1);

    const sessionsPath = `/sessions/${session.id}`;
    const moderators = `${sessionsPath}/moderators`;
    await request(`${moderators}/${viewer.id}`, 204, 'PUT', supportToken);
    await request(`${moderators}/${viewer.id}`, 204, 'PUT', supportToken);
    assert.equal((await request(moderators, 200, 'GET', supportToken)).data[0].userId, viewer.id);
    await request(`${moderators}/${viewer.id}`, 204, 'DELETE', supportToken);
    assert.equal((await db.select().from(liveSessionModerators).where(eq(liveSessionModerators.sessionId, session.id))).length, 0);

    const [comment] = await db.insert(liveComments).values({
      sessionId: session.id, userId: viewer.id, profileType: 'personal', profileId: viewer.id,
      body: 'Reported comment fixture', clientRequestId: randomUUID(),
    }).returning();
    const [report] = await db.insert(liveReports).values({
      sessionId: session.id, reporterUserId: host.id, commentId: comment.id, reason: 'Spam',
    }).returning();
    const reports = await request('/reports?status=open', 200, 'GET', supportToken);
    assert.equal(reports.data.find((row: { id: string }) => row.id === report.id).commentBody, comment.body);
    const reportPath = `/reports/${report.id}`;
    await request(reportPath, 200, 'PATCH', supportToken, { status: 'resolved', note: 'Reviewed' });
    await request(reportPath, 200, 'PATCH', supportToken, { status: 'resolved', note: 'Ignored retry' });
    await request(reportPath, 409, 'PATCH', supportToken, { status: 'dismissed' });
    const [resolved] = await db.select().from(liveReports).where(eq(liveReports.id, report.id));
    assert.equal(resolved.resolutionNote, 'Reviewed');

    await request(`${sessionsPath}/stop`, 204, 'POST', supportToken);
    await request(`${sessionsPath}/stop`, 204, 'POST', supportToken);
    assert.equal(stop.mock.callCount(), 1);
    const [closed] = await db.select().from(liveSessions).where(eq(liveSessions.id, session.id));
    assert.equal(closed.status, 'ended');
    const actions = await db.select().from(liveModerationEvents).where(eq(liveModerationEvents.sessionId, session.id));
    assert.deepEqual(actions.map(event => event.action).sort(), ['emergency_stop', 'moderator_assigned', 'moderator_revoked', 'report_resolved']);
    assert.equal((await request(`/history?sessionId=${session.id}`, 200, 'GET', supportToken)).data.length, 4);
  } finally {
    if (mobileIds.length) {
      await db.delete(liveHostEligibility).where(inArray(liveHostEligibility.profileId, mobileIds));
      await db.delete(mobileUsers).where(inArray(mobileUsers.id, mobileIds));
    }
    if (adminIds.length) {
      await db.delete(auditLogs).where(inArray(auditLogs.actorId, adminIds));
      await db.delete(users).where(inArray(users.id, adminIds));
    }
    await db.delete(liveSettings).where(eq(liveSettings.id, 'global'));
    if (previous) await db.insert(liveSettings).values(previous);
    await sql.end();
  }
});
