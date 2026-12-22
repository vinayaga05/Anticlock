import { Hono } from 'hono';
import { z } from 'zod';
import { sql } from '../db/client.js';
import { requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import { httpError, ApiError } from '../lib/httpError.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Enter a valid date in YYYY-MM-DD format');
const submission = z.object({
  title: z.string().trim().min(3).max(120), description: z.string().trim().min(10).max(3000),
  category: z.string().trim().min(2).max(80), location: z.string().trim().max(200),
  rules: z.string().trim().min(3).max(2000), startDate: date, endDate: date,
}).refine(value => value.endDate >= value.startDate, { message: 'End date must be on or after start date' });
const idSchema = z.string().uuid();
const selectFields = sql`c.id, c.title, c.description, c.category, c.location, c.rules,
  c.start_date::text AS "startDate", c.end_date::text AS "endDate", c.review_status AS "reviewStatus",
  c.creator_id AS "creatorId", u.display_name AS "creatorName", c.created_at AS "createdAt",
  (SELECT count(*)::int FROM community_challenge_participations p WHERE p.challenge_id = c.id) AS "participantCount"`;
export const challengeMobileRoutes = new Hono<AppEnv>();
challengeMobileRoutes.use('*', requireAuth);
challengeMobileRoutes.use('*', async (c, next) => {
  if (c.get('auth').kind !== 'mobile') return c.json({ error: { code: 'forbidden', message: 'Mobile session required' } }, 403);
  const [account] = await sql`SELECT id FROM mobile_users WHERE id = ${c.get('auth').sub}::uuid AND is_active = true`;
  if (!account) return c.json({ error: { code: 'forbidden', message: 'Active mobile account required' } }, 403);
  await next();
});
challengeMobileRoutes.get('/', async c => {
  try {
    const userId = c.get('auth').sub;
    const challenges = await sql`SELECT ${selectFields}, EXISTS(SELECT 1 FROM community_challenge_participations p WHERE p.challenge_id = c.id AND p.mobile_user_id = ${userId}::uuid) AS participating FROM community_challenges c JOIN mobile_users u ON u.id = c.creator_id WHERE c.review_status = 'approved' OR c.creator_id = ${userId}::uuid ORDER BY c.created_at DESC`;
    c.header('Cache-Control', 'private, no-store');
    return c.json({ challenges });
  } catch (error) { const { status, body } = httpError(error, 'challenges'); return c.json(body, status); }
});
challengeMobileRoutes.post('/', async c => {
  try {
    const input = submission.parse(await c.req.json());
    const [created] = await sql`INSERT INTO community_challenges (creator_id, title, description, category, location, rules, start_date, end_date)
      VALUES (${c.get('auth').sub}::uuid, ${input.title}, ${input.description}, ${input.category}, ${input.location}, ${input.rules}, ${input.startDate}::date, ${input.endDate}::date) RETURNING id`;
    return c.json({ id: created.id }, 201);
  } catch (error) { const { status, body } = httpError(error, 'challenges'); return c.json(body, status); }
});
challengeMobileRoutes.get('/:id', async c => {
  try {
    const userId = c.get('auth').sub;
    const id = idSchema.parse(c.req.param('id'));
    const [challenge] = await sql`SELECT ${selectFields}, EXISTS(SELECT 1 FROM community_challenge_participations p WHERE p.challenge_id = c.id AND p.mobile_user_id = ${userId}::uuid) AS participating FROM community_challenges c JOIN mobile_users u ON u.id = c.creator_id WHERE c.id = ${id}::uuid AND (c.review_status = 'approved' OR c.creator_id = ${userId}::uuid)`;
    if (!challenge) throw new ApiError(404, 'not_found', 'Challenge not found.');
    c.header('Cache-Control', 'private, no-store');
    return c.json({ challenge });
  } catch (error) { const { status, body } = httpError(error, 'challenges'); return c.json(body, status); }
});
challengeMobileRoutes.post('/:id/participate', async c => {
  try {
    const id = idSchema.parse(c.req.param('id'));
    const userId = c.get('auth').sub;
    const [challenge] = await sql`SELECT id FROM community_challenges WHERE id = ${id}::uuid AND review_status = 'approved'`;
    if (!challenge) throw new ApiError(404, 'not_found', 'Approved challenge not found.');
    const [created] = await sql`INSERT INTO community_challenge_participations (challenge_id, mobile_user_id) VALUES (${id}::uuid, ${userId}::uuid) ON CONFLICT (challenge_id, mobile_user_id) DO NOTHING RETURNING id, joined_at AS "joinedAt"`;
    const [participation] = created ? [created] : await sql`SELECT id, joined_at AS "joinedAt" FROM community_challenge_participations WHERE challenge_id = ${id}::uuid AND mobile_user_id = ${userId}::uuid`;
    return c.json({ participation, alreadyParticipating: !created });
  } catch (error) { const { status, body } = httpError(error, 'challenges'); return c.json(body, status); }
});
export const challengeAdminRoutes = new Hono<AppEnv>();
challengeAdminRoutes.use('*', requireAuth);
challengeAdminRoutes.get('/', requirePermission('catalog.read'), async c => {
  try {
    const challenges = await sql`SELECT ${selectFields} FROM community_challenges c JOIN mobile_users u ON u.id = c.creator_id WHERE c.review_status = 'pending_review' ORDER BY c.created_at ASC LIMIT 200`;
    c.header('Cache-Control', 'private, no-store');
    return c.json({ challenges });
  } catch (error) { const { status, body } = httpError(error, 'challenges'); return c.json(body, status); }
});
challengeAdminRoutes.post('/:id/approve', requirePermission('moderation.act'), async c => {
  try {
    const id = idSchema.parse(c.req.param('id'));
    const [updated] = await sql`UPDATE community_challenges SET review_status = 'approved', reviewed_by = ${c.get('auth').sub}::uuid, reviewed_at = now() WHERE id = ${id}::uuid AND review_status = 'pending_review' RETURNING id`;
    if (!updated) throw new ApiError(404, 'not_found', 'Pending challenge not found.');
    return c.json({ id: updated.id });
  } catch (error) { const { status, body } = httpError(error, 'challenges'); return c.json(body, status); }
});
