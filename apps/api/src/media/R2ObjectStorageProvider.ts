import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';
import type { MediaAccessLevel, MediaTransform } from '@anticlock/contracts';
import type {
  ObjectMetadata,
  ObjectStorageProvider,
  StorageBucket,
  UploadTarget,
} from './ObjectStorageProvider.js';

/** docker-compose often injects `R2_BUCKET_*=` as "" — `??` does not fall back. */
function envBucket(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

function bucketName(bucket: StorageBucket): string {
  if (bucket === 'private-documents') {
    return envBucket(
      process.env.R2_BUCKET_PRIVATE,
      'anticlock-private-documents',
    );
  }
  // Production media lives in `reels`; anticlock-public-media is not created.
  return envBucket(process.env.R2_BUCKET_PUBLIC, 'reels');
}

/** Public delivery URLs are only valid when this bucket has a configured CDN/custom domain. */
export function r2PublicDeliveryUrl(key: string): string | null {
  const base = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/$/, '');
  if (!base) return null;
  const encodedKey = key
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/');
  return `${base}/${encodedKey}`;
}

export class R2ObjectStorageProvider implements ObjectStorageProvider {
  readonly name = 'r2' as const;
  private client: S3Client;

  constructor() {
    const accountId = process.env.R2_ACCOUNT_ID;
    const endpoint =
      process.env.R2_ENDPOINT ??
      (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);
    if (
      !endpoint ||
      !process.env.R2_ACCESS_KEY_ID ||
      !process.env.R2_SECRET_ACCESS_KEY
    ) {
      throw new Error('R2 credentials are not configured');
    }
    this.client = new S3Client({
      region: 'auto',
      endpoint,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
      // Keep checksum query params off presigned PUT URLs (R2 + mobile clients).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  private async ensureBucket(bucket: StorageBucket, label: string): Promise<void> {
    const Bucket = bucketName(bucket);
    try {
      await this.client.send(new HeadBucketCommand({ Bucket }));
      return;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } })
        .$metadata?.httpStatusCode;
      if (status !== 404) {
        console.warn(
          `[media] ${label} bucket check failed (${status ?? 'unknown'})`,
        );
        return;
      }
    }
    try {
      await this.client.send(new CreateBucketCommand({ Bucket }));
      console.log(`[media] created ${label} bucket ${Bucket}`);
    } catch (err) {
      console.warn(
        `[media] could not create ${label} bucket`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  /**
   * KYC photos are signed directly to the private bucket. A missing bucket
   * makes that PUT return 404, so create it once when the API starts.
   */
  async ensurePrivateBucket(): Promise<void> {
    await this.ensureBucket('private-documents', 'private document');
  }

  /** Profile logos / public media use the public bucket. */
  async ensurePublicBucket(): Promise<void> {
    await this.ensureBucket('public-media', 'public media');
  }

  async createUploadTarget(input: {
    bucket: StorageBucket;
    key: string;
    contentType: string;
    maxBytes: number;
    sessionId?: string;
  }): Promise<UploadTarget> {
    void input.maxBytes;
    void input.sessionId;
    const command = new PutObjectCommand({
      Bucket: bucketName(input.bucket),
      Key: input.key,
      ContentType: input.contentType,
    });
    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: 900,
    });
    return {
      method: 'PUT',
      uploadUrl,
      headers: { 'Content-Type': input.contentType },
    };
  }

  async putObject(input: {
    bucket: StorageBucket;
    key: string;
    body: Buffer;
    contentType: string;
    cacheControl?: string;
    signal?: AbortSignal;
  }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: bucketName(input.bucket),
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        CacheControl: input.cacheControl,
      }),
      { abortSignal: input.signal },
    );
  }

  async putObjectStream(input: {
    bucket: StorageBucket; key: string; body: Readable; contentType: string; byteSize: number; signal: AbortSignal;
  }): Promise<void> {
    await this.client.send(new PutObjectCommand({
      Bucket: bucketName(input.bucket), Key: input.key, Body: input.body,
      ContentType: input.contentType, ContentLength: input.byteSize,
    }), { abortSignal: input.signal });
  }

  async getObjectBuffer(input: {
    bucket: StorageBucket;
    key: string;
    range?: { start: number; end: number };
  }): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: bucketName(input.bucket),
        Key: input.key,
        Range: input.range ? `bytes=${input.range.start}-${input.range.end}` : undefined,
      }),
    );
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new Error('Empty object body');
    return Buffer.from(bytes);
  }

  async getObjectPrefix(input: {
    bucket: StorageBucket;
    key: string;
    byteLength: number;
  }): Promise<Buffer> {
    return input.byteLength > 0
      ? this.getObjectBuffer({ ...input, range: { start: 0, end: input.byteLength - 1 } })
      : Buffer.alloc(0);
  }

  async finalizeUpload(input: {
    bucket: StorageBucket;
    sourceKey: string;
    destinationKey: string;
    sourceEtag?: string;
  }): Promise<void> {
    const bucket = bucketName(input.bucket);
    const encodedSourceKey = input.sourceKey
      .split('/')
      .map(part => encodeURIComponent(part))
      .join('/');
    await this.client.send(
      new CopyObjectCommand({
        Bucket: bucket,
        Key: input.destinationKey,
        CopySource: `/${bucket}/${encodedSourceKey}`,
        ...(input.sourceEtag ? { CopySourceIfMatch: input.sourceEtag } : {}),
      }),
    );

    // The client-visible presigned URL applies only to the staging source.
    // A failed cleanup is non-fatal: the completed asset already uses the
    // immutable destination key and lifecycle rules can clean leftovers.
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: input.sourceKey,
        }),
      );
    } catch {
      /* Best-effort staging cleanup. */
    }
  }

  async verifyObject(input: {
    bucket: StorageBucket;
    key: string;
  }): Promise<ObjectMetadata | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: bucketName(input.bucket),
          Key: input.key,
        }),
      );
      return {
        byteSize: res.ContentLength ?? 0,
        contentType: res.ContentType,
        etag: res.ETag,
      };
    } catch {
      return null;
    }
  }

  async deleteObject(input: {
    bucket: StorageBucket;
    key: string;
  }): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: bucketName(input.bucket),
        Key: input.key,
      }),
    );
  }

  async createDownloadUrl(input: {
    bucket: StorageBucket;
    key: string;
    accessLevel: MediaAccessLevel;
    expiresInSeconds?: number;
    transform?: MediaTransform;
  }): Promise<string | null> {
    // Never expose raw R2 keys through a public custom domain. Every delivery
    // URL must be minted by the API after its caller has checked publication,
    // visibility, moderation, and ownership rules. Signed URLs also keep the
    // bucket private and naturally expire if an asset is later unpublished.
    const command = new GetObjectCommand({
      Bucket: bucketName(input.bucket),
      Key: input.key,
    });
    return getSignedUrl(this.client, command, {
      expiresIn: input.expiresInSeconds ?? 900,
    });
  }
}
