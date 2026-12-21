import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { db } from '../db/client.js';
import { mobileUsers } from '../db/schema.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { optionalAuth, requireAdminSession, requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import {
  getInfluencerApplication, influencerApplicationHistory, listInfluencerApplications, maxInfluencerEvidenceBytes,
  reviewInfluencerApplication, submitInfluencerApplication, viewInfluencerApplicationEvidence,
} from '../influencers/InfluencerApplicationService.js';
import {
  changeCollaboration, changeOfferState, changePromotion, createOffer, getMyInfluencerProfile, getPublicProfile, getPublicPromotion,
  influencerAdminOverview, listCollaborations, listMessages, listOffers, moderatePromotion, moderateReview, openDispute,
  resolveDispute, saveProfile, savePromotion, sendMessage, startCollaboration, submitReview,
} from '../influencers/InfluencerService.js';

export const influencerMobileRoutes = new Hono<AppEnv>();
export const influencerPublicRoutes = new Hono<AppEnv>();
export const influencerAdminRoutes = new Hono<AppEnv>();

type RequestContext = Context<AppEnv>;
const role = z.enum(['influencer', 'seller']);
const profileName = z.string().trim().min(1).max(32);
const id = z.string().uuid();
const optionalReason = z.string().trim().min(1).max(1200).optional();
const reason = z.string().trim().min(1).max(1200);
const date = z.string().datetime({ offset: true }).transform(input => new Date(input));
const rating = z.number().int().min(1).max(5);
const viewQuery = z.object({ role: role.default('influencer'), businessId: id.optional() });
const profileInput = z.object({
  username: profileName, displayName: z.string().trim().min(1).max(80), photoMediaId: id.optional(),
  bio: z.string().trim().min(1).max(300), categories: z.array(z.string().trim().min(1).max(30)).min(1).max(8),
  portfolioMediaId: id.nullable().optional(),
}).strict();
const applicationInput = z.object({
  photoMediaId: z.string().uuid().optional(),
  dateOfBirth: z.string().date().refine(value => value <= new Date().toISOString().slice(0, 10), 'Date of birth cannot be in the future.').optional(),
  location: z.string().trim().min(1).max(80).optional(),
  documentType: z.enum(['passport', 'driving_licence']),
  consent: z.literal('true'),
  evidence: z.instanceof(File),
}).strict();
const version = z.number().int().min(1).max(2147483647);
const applicationReviewer = [requireAuth, requireAdminSession, requirePermission('influencers.identity_review')] as const;

async function input<T extends z.ZodTypeAny>(c: RequestContext, schema: T): Promise<z.output<T>> {
  let value: unknown;
  try { value = await c.req.json(); }
  catch { throw new ApiError(400, 'validation_error', 'A valid JSON request is required.'); }
  return schema.parse(value);
}

async function mobile(c: RequestContext) {
  const auth = c.get('auth');
  if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
  const [user] = await db.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, auth.sub), eq(mobileUsers.isActive, true))).limit(1);
  if (!user) throw new ApiError(403, 'forbidden', 'An active mobile account is required.');
  return user.id;
}
function admin(c: RequestContext) {
  const auth = c.get('auth');
  if (auth.kind !== 'admin') throw new ApiError(403, 'forbidden', 'Admin session required.');
  return auth;
}

function endpoint<T>(
  work: (c: RequestContext) => Promise<T>,
  success: 200 | 201 = 200,
) {
  return async (c: RequestContext) => {
    try { return c.json(await work(c), success); }
    catch (error) {
      const result = httpError(error, 'influencer');
      return c.json(result.body, result.status);
    }
  };
}
const pathId = (c: RequestContext) => id.parse(c.req.param('id'));

function applicationEndpoint(work: (c: RequestContext) => Promise<Response>) {
  return async (c: RequestContext) => {
    c.header('Cache-Control', 'private, no-store');
    try { return await work(c); }
    catch (error) {
      const safeError = error instanceof ApiError || error instanceof z.ZodError
        ? error
        : new Error('Influencer application request failed.');
      const result = httpError(safeError, 'influencer-application');
      return c.json(result.body, result.status);
    }
  };
}

const viewerId = (c: RequestContext) => c.get('auth')?.kind === 'mobile' ? c.get('auth').sub : undefined;
influencerPublicRoutes.get('/profiles/:username', optionalAuth, endpoint(c => getPublicProfile(profileName.parse(c.req.param('username')), viewerId(c))));
influencerPublicRoutes.get('/promotions/:id', optionalAuth, endpoint(async c => ({ promotion: await getPublicPromotion(pathId(c), viewerId(c)) })));

influencerMobileRoutes.get('/me', requireAuth, endpoint(async c => getMyInfluencerProfile(await mobile(c))));
influencerMobileRoutes.put('/me', requireAuth, endpoint(async c => saveProfile(await mobile(c), await input(c, profileInput))));
influencerMobileRoutes.get('/application', requireAuth, applicationEndpoint(async c =>
  c.json(await getInfluencerApplication(await mobile(c)))));
influencerMobileRoutes.post('/application', requireAuth, bodyLimit({
  maxSize: maxInfluencerEvidenceBytes + 16 * 1024,
  onError: c => c.json({ error: { code: 'identity_evidence_too_large', message: 'Choose a redacted JPEG or PNG up to 5 MB.' } }, 413),
}), applicationEndpoint(async c => {
  const userId = await mobile(c);
  let form: FormData;
  try { form = await c.req.formData(); }
  catch { throw new ApiError(400, 'invalid_application_form', 'Send application details and a redacted document image.'); }
  if (Array.from(form.keys()).some(key => form.getAll(key).length !== 1)) {
    throw new ApiError(400, 'invalid_application_form', 'Each application field must be supplied once.');
  }
  const { evidence, consent: _consent, ...details } = applicationInput.parse(Object.fromEntries(form));
  return c.json(await submitInfluencerApplication(userId, details, evidence), 201);
}));
influencerMobileRoutes.get('/offers', requireAuth, endpoint(async c => {
  const query = viewQuery.parse(c.req.query());
  return { offers: await listOffers(await mobile(c), query.role, query.businessId) };
}));
influencerMobileRoutes.post('/offers', requireAuth, endpoint(async c => ({
  offer: await createOffer(await mobile(c), await input(c, z.object({
    businessId: id, productId: id, commissionBps: z.number().int().min(1).max(10000),
    startsAt: date, endsAt: date, requirements: z.string().trim().min(1).max(2500),
  }).strict())),
}), 201));
influencerMobileRoutes.patch('/offers/:id/state', requireAuth, endpoint(async c => {
  await mobile(c);
  const payload = await input(c, z.object({ action: z.enum(['pause', 'resume']), reason: optionalReason }).strict());
  return { offer: await changeOfferState(pathId(c), c.get('auth'), payload.action, payload.reason) };
}));
influencerMobileRoutes.get('/collaborations', requireAuth, endpoint(async c => {
  const query = viewQuery.parse(c.req.query());
  return { collaborations: await listCollaborations(await mobile(c), query.role, query.businessId) };
}));
influencerMobileRoutes.post('/offers/:id/apply', requireAuth, endpoint(async c => ({
  collaboration: await startCollaboration(await mobile(c), pathId(c)),
}), 201));
influencerMobileRoutes.post('/offers/:id/invite', requireAuth, endpoint(async c => {
  const userId = await mobile(c);
  const payload = await input(c, z.object({ username: profileName }).strict());
  return { collaboration: await startCollaboration(userId, pathId(c), payload.username) };
}, 201));
influencerMobileRoutes.patch('/collaborations/:id', requireAuth, endpoint(async c => {
  const userId = await mobile(c);
  const payload = await input(c, z.object({ action: z.enum(['approve', 'decline', 'accept']), reason: optionalReason, role: role.optional() }).strict());
  return { collaboration: await changeCollaboration(userId, pathId(c), payload.action, payload.reason, payload.role) };
}));
influencerMobileRoutes.put('/collaborations/:id/promotion', requireAuth, endpoint(async c => ({
  promotion: await savePromotion(await mobile(c), pathId(c), await input(c, z.object({
    mediaId: id, caption: z.string().trim().min(1).max(2200),
  }).strict())),
})));
influencerMobileRoutes.patch('/promotions/:id', requireAuth, endpoint(async c => {
  const userId = await mobile(c);
  const payload = await input(c, z.discriminatedUnion('action', [
    z.object({ action: z.literal('request_changes'), reason }).strict(),
    z.object({ action: z.enum(['submit', 'approve', 'publish']), reason: optionalReason }).strict(),
  ]));
  return { promotion: await changePromotion(userId, pathId(c), payload.action, payload.reason) };
}));
influencerMobileRoutes.post('/collaborations/:id/reviews', requireAuth, endpoint(async c => ({
  review: await submitReview(await mobile(c), pathId(c), await input(c, z.object({
    rating, communication: rating, contentQuality: rating, reliability: rating, body: z.string().trim().max(2000).optional(),
  }).strict())),
}), 201));
influencerMobileRoutes.post('/collaborations/:id/disputes', requireAuth, endpoint(async c => {
  const userId = await mobile(c);
  const payload = await input(c, z.object({ reason, role: role.optional() }).strict());
  return { dispute: await openDispute(userId, pathId(c), payload.reason, payload.role) };
}, 201));
influencerMobileRoutes.get('/collaborations/:id/messages', requireAuth, endpoint(async c => {
  const payload = viewQuery.extend({ before: date.optional() }).parse(c.req.query());
  return listMessages(await mobile(c), pathId(c), payload.role, payload.before);
}));
influencerMobileRoutes.post('/collaborations/:id/messages', requireAuth, endpoint(async c => {
  const userId = await mobile(c);
  const payload = await input(c, viewQuery.extend({ message: z.string().trim().min(1).max(1500) }).strict());
  return { message: await sendMessage(userId, pathId(c), payload.role, payload.message) };
}, 201));

influencerAdminRoutes.get('/overview', requireAuth, requirePermission('catalog.read'), endpoint(async c => {
  admin(c);
  return influencerAdminOverview();
}));
influencerAdminRoutes.get('/applications', ...applicationReviewer, applicationEndpoint(async c => {
  const query = z.object({
    status: z.enum(['pending', 'changes_requested', 'approved', 'rejected', 'suspended']).default('pending'),
    page: z.coerce.number().int().min(0).max(10000).default(0),
  }).parse(c.req.query());
  return c.json(await listInfluencerApplications(query.status, query.page));
}));
influencerAdminRoutes.get('/applications/:id/history', ...applicationReviewer, applicationEndpoint(async c =>
  c.json(await influencerApplicationHistory(pathId(c)))));
influencerAdminRoutes.get('/applications/:id/evidence', ...applicationReviewer, applicationEndpoint(async c => {
  const wanted = version.parse(Number(c.req.query('version')));
  const document = await viewInfluencerApplicationEvidence(pathId(c), wanted, c.get('auth').sub);
  return c.body(document.bytes, 200, {
    'Content-Type': document.mimeType, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'",
  });
}));
influencerAdminRoutes.patch('/applications/:id', ...applicationReviewer, bodyLimit({ maxSize: 8 * 1024 }), applicationEndpoint(async c => {
  const details = await input(c, z.object({
    version, decision: z.enum(['approve', 'request_changes', 'reject', 'suspend']), reason,
  }).strict());
  return c.json(await reviewInfluencerApplication(pathId(c), c.get('auth').sub, details));
}));
influencerAdminRoutes.patch('/offers/:id/state', requireAuth, requirePermission('catalog.write'), endpoint(async c => {
  const actor = admin(c);
  const payload = await input(c, z.object({ action: z.enum(['pause', 'resume']), reason }).strict());
  return { offer: await changeOfferState(pathId(c), actor, payload.action, payload.reason) };
}));
influencerAdminRoutes.patch('/promotions/:id/moderation', requireAuth, requirePermission('moderation.act'), endpoint(async c => {
  const actor = admin(c);
  const payload = await input(c, z.object({ action: z.enum(['remove', 'restore']), reason }).strict());
  return { promotion: await moderatePromotion(actor, pathId(c), payload.action, payload.reason) };
}));
influencerAdminRoutes.patch('/reviews/:id/moderation', requireAuth, requirePermission('moderation.act'), endpoint(async c => {
  const actor = admin(c);
  const payload = await input(c, z.object({ action: z.enum(['hide', 'restore']), reason }).strict());
  return { review: await moderateReview(actor, pathId(c), payload.action, payload.reason) };
}));
influencerAdminRoutes.patch('/disputes/:id', requireAuth, requirePermission('moderation.act'), endpoint(async c => {
  const actor = admin(c);
  const payload = await input(c, z.object({ outcome: z.enum(['seller_caused', 'influencer_at_fault', 'resolved']), resolution: reason }).strict());
  return { dispute: await resolveDispute(actor, pathId(c), payload.outcome, payload.resolution) };
}));
