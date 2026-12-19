import { sql, type SQL } from 'drizzle-orm';
import { ApiError } from '../lib/httpError.js';
import type { Query } from './coverage.js';

const eligible = sql`a.access_level='private' AND a.processing_status='ready'
  AND a.moderation_status='approved' AND a.archived_at IS NULL AND a.deleted_at IS NULL
  AND ((a.kind='video' AND a.mime_type='video/mp4') OR
       (a.kind='image' AND a.mime_type IN ('image/jpeg','image/png','image/webp')))`;

const links = sql`provider_candidate_media m JOIN media_assets a ON a.id=m.asset_id`;

// First entry of each kind is its primary. Selection never moves an image above a video.
export function profileGallery(candidate: SQL) {
  return sql`(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'kind', a.kind, 'name', a.original_filename)
    ORDER BY (a.kind='video') DESC, m.selected_at DESC, a.id), '[]'::jsonb)
    FROM ${links} WHERE m.candidate_id=${candidate} AND ${eligible})`;
}

export async function changeProfileMedia(
  run: Query,
  id: string,
  asset: string,
  actor: string,
  remove: boolean
) {
  // Closely spaced selections can share a database clock tick. Preserve their order.
  const rows = await run(
    remove
      ? sql`DELETE FROM provider_candidate_media WHERE candidate_id=${id} AND asset_id=${asset} RETURNING asset_id`
      : sql`INSERT INTO provider_candidate_media(candidate_id,asset_id,selected_by,selected_at)
      SELECT p.id,a.id,${actor}::uuid,GREATEST(clock_timestamp(),
        (SELECT max(selected_at) + interval '1 microsecond' FROM provider_candidate_media WHERE candidate_id=p.id))
      FROM provider_candidates p CROSS JOIN media_assets a
      WHERE p.id=${id} AND a.id=${asset} AND ${eligible}
        AND ((a.created_by=${actor} AND (
            starts_with(a.storage_key,'private/discovery-' || p.id::text || '/' || a.id::text || '/')
            OR (a.bucket='private-documents' AND EXISTS (
              SELECT 1 FROM doctor_import_uploads
              WHERE doctor_id=p.id AND asset_id=a.id
            ))
          ))
          OR EXISTS (SELECT 1 FROM provider_candidate_media WHERE candidate_id=p.id AND asset_id=a.id))
      ON CONFLICT (candidate_id,asset_id) DO UPDATE SET selected_at=excluded.selected_at, selected_by=excluded.selected_by
      RETURNING asset_id`
  );
  if (!rows.length) throw new ApiError(404, 'not_found', 'Profile or eligible upload unavailable.');
  const [row] = await run(sql`SELECT ${profileGallery(sql`${id}::uuid`)} AS media`);
  return row.media;
}

export async function profileFile(run: Query, id: string, asset: string) {
  const [file] = await run<{ bucket: string; storage_key: string; byte_size:number|null; mime_type: string }>(sql`
    SELECT a.bucket,a.storage_key,a.byte_size,a.mime_type FROM ${links}
    WHERE m.candidate_id=${id} AND m.asset_id=${asset} AND ${eligible}`);
  if (!file) throw new ApiError(404, 'not_found', 'Profile media unavailable.');
  return file;
}
