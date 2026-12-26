import type { TransactionSql } from 'postgres';
import type {
  StudioDraft,
  StudioDraftSummary,
  StudioAsset,
  StudioSave,
} from '@anticlock/contracts/social-studio';
import { sql } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';
import { assetFields } from './assets.js';

export async function listDrafts(business: string, cursor?: string) {
  const rows = await sql<StudioDraftSummary[]>`
    SELECT id, version, updated_at AS "updatedAt",
      left(coalesce(nullif(btrim(content->>'title'), ''), nullif(btrim(content->>'text'), ''),
        nullif(btrim(content->>'description'), ''), 'Media draft'), 100) AS title,
      ARRAY(SELECT p->>'platform' FROM jsonb_array_elements(content->'plans') p) AS platforms
    FROM social_studio_drafts
    WHERE business_id = ${business}
      ${
        cursor
          ? sql`AND (updated_at, id) < (SELECT updated_at, id FROM social_studio_drafts WHERE business_id = ${business} AND id = ${cursor})`
          : sql``
      }
    ORDER BY updated_at DESC, id DESC LIMIT 26`;
  return { drafts: rows.slice(0, 25), next: rows.length > 25 ? rows[24].id : null };
}

// Fetch the content and its ordered media in the same database snapshot.
export async function getDraft(business: string, id: string, db: TransactionSql | typeof sql = sql) {
  const [draft] = await db<StudioDraft[]>`SELECT d.id, d.version, d.content, d.updated_at AS "updatedAt",
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'mime', a.mime, 'byteSize', a.byte_size,
      'width', a.width, 'height', a.height, 'durationMs', a.duration_ms) ORDER BY link.position)
      FROM social_studio_draft_assets link JOIN social_studio_assets a
        ON a.business_id = link.business_id AND a.id = link.asset_id
      WHERE link.business_id = d.business_id AND link.draft_id = d.id), '[]') AS assets
    FROM social_studio_drafts d WHERE d.business_id = ${business} AND d.id = ${id}`;
  if (!draft) throw new ApiError(404, 'not_found', 'Draft unavailable.');
  return draft;
}

async function lockAssets(tx: TransactionSql, business: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx<StudioAsset[]>`SELECT ${assetFields} FROM social_studio_assets
    WHERE business_id = ${business} AND ready AND id IN ${tx(ids)}
    ORDER BY id FOR UPDATE`;
  if (rows.length !== ids.length)
    throw new ApiError(400, 'invalid_media', 'An attachment is unavailable. Choose it again.');
  return ids.map((id) => rows.find((row) => row.id === id)!);
}

export async function saveDraft(business: string, id: string, user: string, input: StudioSave) {
  const { content, version, assetIds } = input;
  return sql.begin(async (tx) => {
    // Serialize first saves as well as edits. An identical retry of the last
    // save must return that version without creating another audit event.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${business + '/' + id}, 0))`;
    const [current] = await tx`SELECT version, updated_at, updated_by, content = ${JSON.stringify(
      content,
    )}::jsonb AS identical
      FROM social_studio_drafts WHERE business_id = ${business} AND id = ${id} FOR UPDATE`;
    const assets = await lockAssets(tx, business, assetIds);
    if ((current?.version ?? 0) !== version) {
      if (current?.version === version + 1 && current.identical && current.updated_by === user) {
        const links = await tx`SELECT asset_id FROM social_studio_draft_assets
          WHERE business_id = ${business} AND draft_id = ${id} ORDER BY position`;
        if (links.length === assetIds.length && links.every((link, i) => link.asset_id === assetIds[i])) {
          return { id, version: current.version, updatedAt: current.updated_at, content, assets };
        }
      }
      throw new ApiError(
        409,
        'draft_changed',
        'This draft changed. Save a copy or reopen the latest version.',
      );
    }
    const [saved] = await tx`INSERT INTO social_studio_drafts
      (business_id,id,version,content,created_by,updated_by)
      VALUES (${business},${id},1,${JSON.stringify(content)}::jsonb,${user},${user})
      ON CONFLICT (business_id,id) DO UPDATE SET version = social_studio_drafts.version + 1,
        content = excluded.content, updated_by = excluded.updated_by, updated_at = clock_timestamp()
      RETURNING version, updated_at`;
    await tx`UPDATE social_studio_targets SET state='canceled',detail='Draft edited. Approve the new revision.',
      updated_at=now(),lease=NULL,lease_until=NULL,progress='{}' WHERE business_id=${business} AND draft_id=${id}
      AND started_at IS NULL AND state IN ('queued','scheduled','processing','uploaded','failed','needs_reconnect')`;
    await tx`DELETE FROM social_studio_draft_assets WHERE business_id = ${business} AND draft_id = ${id}`;
    if (assetIds.length) {
      await tx`INSERT INTO social_studio_draft_assets ${tx(
        assetIds.map((asset_id, position) => ({
          business_id: business,
          draft_id: id,
          asset_id,
          position,
        })),
      )}`;
    }
    await tx`INSERT INTO audit_logs (actor_id,action,entity_type,entity_id,metadata)
      VALUES (${user},'social_studio.draft_saved','social_studio_draft',${id},
        ${JSON.stringify({ businessId: business, version: saved.version })}::jsonb)`;
    return { id, version: saved.version, updatedAt: saved.updated_at, content, assets };
  });
}
