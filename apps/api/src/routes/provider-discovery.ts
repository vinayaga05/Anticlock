import { mediaMetrics } from '../discovery/mediaMetrics.js';
import { changeProfileMedia, profileFile } from '../discovery/profileMedia.js';
import { storedMediaResponse } from '../lib/mediaFileResponse.js';
import { mediaService } from '../media/MediaService.js';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { httpError } from '../lib/httpError.js';
import {
  requireAdminSession,
  requireAuth,
  requirePermission,
  type AppEnv,
} from '../middleware/auth.js';
import {
  activeCategory,
  areaEdit,
  candidateQueue,
  candidateCounts,
  candidateFilters,
  decideCandidate,
  decision,
  ensureChanged,
  importCandidates,
  importRequest,
  planRequest,
  planTasks,
  query,
  taskEdit,
} from '../discovery/coverage.js';
import { settings, photoSettings, candidatePhotos, candidateReviews } from '../discovery/photoLookup.js';
import {
  doctorDuplicateDecision, doctorImportDuplicates, doctorImportProvenance, doctorImportRun,
  doctorImportRuns, doctorImportSettings, enqueueDoctorImport, resolveDoctorDuplicate,
  saveDoctorInstructions, startDoctorImport,
} from '../discovery/doctorImport.js';

export const discoveryAdminRoutes = new Hono<AppEnv>();
const edit = requirePermission('provider.verify');
const directoryBody = bodyLimit({ maxSize: 256 * 1024 });
const importBody = bodyLimit({ maxSize: 2 * 1024 * 1024 });
discoveryAdminRoutes.use(
  '*',
  requireAuth,
  requireAdminSession,
  requirePermission('provider.read'),
  (c, next) => c.req.path.endsWith('/doctor-import/runs') && c.req.method === 'POST'
    ? importBody(c, next) : directoryBody(c, next),
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    await next();
  }
);
discoveryAdminRoutes.onError((err, c) => {
  // Drizzle errors can include bound values. Do not log private candidate records.
  const { status, body } = httpError(
    err instanceof z.ZodError || 'status' in err ? err : new Error('Directory operation failed')
  );
  return c.json(body, status);
});
discoveryAdminRoutes.get('/coverage', async (c) => {
  const category = z.string().max(150).default('health.doctors').parse(c.req.query('categoryId'));
  const [areas, categories, tasks] = await Promise.all([
    query(
      sql`SELECT * FROM discovery_areas WHERE id='py-pdy-city' OR parent_id='py-pdy-city' ORDER BY id`
    ),
    query(sql`SELECT c.id,c.name FROM service_categories c JOIN service_trees t ON t.id=c.tree_id
      WHERE ${activeCategory} ORDER BY c.name`),
    query(sql`SELECT id,area_id,variant,status,revision,evidence FROM discovery_tasks
      WHERE category_id=${category} ORDER BY area_id,variant`),
  ]);
  return c.json({ areas, categories, tasks });
});
discoveryAdminRoutes.put('/areas/:id', edit, async (c) => {
  const input = areaEdit.parse(await c.req.json().catch(() => null));
  const g = input.geometry;
  ensureChanged(
    await query(sql`UPDATE discovery_areas SET
    aliases=ARRAY(SELECT DISTINCT jsonb_array_elements_text(${JSON.stringify(
      input.aliases
    )}::jsonb)),
    latitude=${g?.latitude ?? null}, longitude=${g?.longitude ?? null}, radius_m=${
      g?.radiusM ?? null
    },
    geometry_source=${g?.source ?? null}, revision=revision+1
    WHERE id=${c.req.param('id')} AND revision=${
      input.revision
    } AND kind IN ('city','ward','locality') RETURNING id`)
  );
  return c.json({ ok: true });
});
discoveryAdminRoutes.post('/tasks', edit, async (c) =>
  c.json(
    await planTasks(planRequest.parse(await c.req.json().catch(() => null)), c.get('auth').sub)
  )
);
discoveryAdminRoutes.put('/tasks/:id', edit, async (c) => {
  const input = taskEdit.parse(await c.req.json().catch(() => null));
  const id = z.string().uuid().parse(c.req.param('id'));
  ensureChanged(
    await query(sql`UPDATE discovery_tasks SET status=${input.status},evidence=${input.evidence},
    revision=revision+1,updated_by=${c.get('auth').sub}::uuid,updated_at=now()
    WHERE id=${id} AND revision=${input.revision} RETURNING id`)
  );
  return c.json({ ok: true });
});
discoveryAdminRoutes.post('/candidates', edit, async (c) =>
  c.json(
    await importCandidates(
      importRequest.parse(await c.req.json().catch(() => null)),
      c.get('auth').sub
    )
  )
);
discoveryAdminRoutes.get('/candidates', async (c) => {
  const offset = z.coerce.number().int().min(0).max(100000).default(0).parse(c.req.query('offset'));
  const status = z
    .enum(['candidate', 'shortlisted', 'rejected'])
    .default('candidate')
    .parse(c.req.query('status'));
  const filters = candidateFilters.parse(c.req.query());
  const [rows, counts] = await Promise.all([
    candidateQueue(offset, query, status, filters),
    candidateCounts(filters),
  ]);
  return c.json({
    data: rows.slice(0, 25),
    counts,
    nextOffset: rows.length > 25 ? offset + 25 : null,
  });
});
discoveryAdminRoutes.get('/media-metrics', requirePermission('audit.read'), (c) =>
  c.json(mediaMetrics.snapshot())
);
discoveryAdminRoutes.get('/candidate-counts', async (c) =>
  c.json(await candidateCounts(candidateFilters.parse(c.req.query())))
);
const doctorOffset = z.coerce.number().int().min(0).max(100000).default(0);
const doctorId = z.string().uuid();
discoveryAdminRoutes.get('/doctor-import/settings', async (c) => c.json(await doctorImportSettings()));
discoveryAdminRoutes.put('/doctor-import/settings', edit, async (c) => {
  const { instructions } = saveDoctorInstructions.parse(await c.req.json().catch(() => null));
  return c.json(await doctorImportSettings(instructions, c.get('auth').sub));
});
discoveryAdminRoutes.get('/doctor-import/runs', async (c) =>
  c.json(await doctorImportRuns(doctorOffset.parse(c.req.query('offset')))));
discoveryAdminRoutes.post('/doctor-import/runs', edit, async (c) =>
  c.json(await enqueueDoctorImport(startDoctorImport.parse(await c.req.json().catch(() => null)), c.get('auth').sub), 202));
discoveryAdminRoutes.get('/doctor-import/runs/:id', async (c) =>
  c.json(await doctorImportRun(doctorId.parse(c.req.param('id')), doctorOffset.parse(c.req.query('offset')))));
discoveryAdminRoutes.get('/doctor-import/duplicates', async (c) =>
  c.json(await doctorImportDuplicates(doctorOffset.parse(c.req.query('offset')))));
discoveryAdminRoutes.post('/doctor-import/duplicates/:id', edit, async (c) =>
  c.json(await resolveDoctorDuplicate(doctorId.parse(c.req.param('id')),
    doctorDuplicateDecision.parse(await c.req.json().catch(() => null)), c.get('auth').sub)));
discoveryAdminRoutes.get('/doctor-import/doctors/:id', async (c) =>
  c.json(await doctorImportProvenance(doctorId.parse(c.req.param('id')))));
discoveryAdminRoutes.get('/photo-settings', async (c) => c.json(await settings(query)));
discoveryAdminRoutes.put('/photo-settings', requirePermission('settings.write'), async (c) => {
  const data = photoSettings.parse(await c.req.json().catch(() => null));
  return c.json(await settings(query, { data, actor: c.get('auth').sub }));
});
discoveryAdminRoutes.get('/candidates/:id/google-photos', async (c) => {
  const id = z.string().uuid().parse(c.req.param('id'));
  const mode = z.enum(['auto', 'gallery']).default('auto').parse(c.req.query('mode'));
  return c.json(await candidatePhotos(query, id, mode));
});
discoveryAdminRoutes.get('/candidates/:id/google-reviews', async (c) => {
  const id = z.string().uuid().parse(c.req.param('id'));
  return c.json(await candidateReviews(query, id));
});
discoveryAdminRoutes.post('/candidates/:id/google-photos/refresh', edit, async (c) => {
  const id = z.string().uuid().parse(c.req.param('id'));
  return c.json(await candidatePhotos(query, id, 'refresh'));
});
discoveryAdminRoutes.post('/candidates/:id/review', edit, async (c) => {
  await decideCandidate(
    z.string().uuid().parse(c.req.param('id')),
    decision.parse(await c.req.json().catch(() => null)),
    c.get('auth').sub
  );
  return c.json({ ok: true });
});

const mediaParams = z.object({ id: z.string().uuid(), asset: z.string().uuid() });
const mediaPath = '/candidates/:id/media/:asset';
discoveryAdminRoutes.get(mediaPath, async (c) => {
  const { id, asset } = mediaParams.parse(c.req.param());
  const file = await profileFile(query, id, asset);
  return storedMediaResponse(
    file.byte_size,
    c.req.raw,
    {
      'Content-Type': file.mime_type,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
    (range) => mediaService.getFileBuffer(file.bucket, file.storage_key, range)
  );
});
discoveryAdminRoutes.on(
  ['PUT', 'DELETE'],
  mediaPath,
  edit,
  requirePermission('media.write'),
  async (c) => {
    const { id, asset } = mediaParams.parse(c.req.param());
    const media = await changeProfileMedia(
      query,
      id,
      asset,
      c.get('auth').sub,
      c.req.method === 'DELETE'
    );
    return c.json({ media });
  }
);
