import { randomUUID } from 'node:crypto';
import { shopProviderVisibility } from './shopDiscoveryVisibility.js';
import { and, desc, eq, ilike, isNull, isNotNull, inArray, lt, or, sql } from 'drizzle-orm';
import type {
  CreateProductRequest,
  CreateUserProductRequest,
  ExploreReviewRequest,
  Product,
  ProductImage,
  ShopMerchantStockRequest,
  UpdateProductRequest,
  UpdateUserProductRequest,
} from '@anticlock/contracts';
import { CreateUserProductRequestSchema } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { influencerOffers } from '../db/influencerSchema.js';
import { auditLogs, exploreSaves, mediaAssets, mobileUsers, productCategories, productImages, products, providerMemberships, providers } from '../db/schema.js';
import { mediaService } from '../media/MediaService.js';
import {
  authorColumnsFor,
  loadPublisher,
  loadPublishers,
  publisherKey,
  publisherRefFromAuthor,
  resolveOwnedPublisher,
  type PublisherRef,
} from '../publishing/publisher.js';
import { notificationService } from '../notifications/NotificationService.js';
import { decodeReviewCursor, encodeReviewCursor } from '../provider/BusinessProfileService.js';
import { hasAcceptedFollow, profilesAreBlocked } from '../social/ProfileFollowService.js';

function appError(message: string, code: string, status: 400 | 403 | 404 | 409) {
  return Object.assign(new Error(message), { code, status });
}

function slugFor(name: string) {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 150) || 'product';
  return `${base}-${randomUUID().slice(0, 8)}`;
}

type ProductRow = typeof products.$inferSelect;
type ProductTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const productCondition = sql<'new' | 'used'>`CASE
  WHEN ${products.metadata}->>'condition' IN ('new', 'used') THEN ${products.metadata}->>'condition'
  WHEN ${products.ownerMobileUserId} IS NOT NULL THEN 'used'
  ELSE 'new'
END`;

const USER_EDITABLE = new Set(['draft', 'changes_requested', 'rejected']);
const REVIEW_STATUS = {
  approve: 'approved', request_changes: 'changes_requested', reject: 'rejected',
  suspend: 'suspended', restore: 'approved', archive: 'archived',
} as const;
const REVIEW_PRODUCT_STATUS = {
  approve: 'published', request_changes: 'draft', reject: 'draft',
  suspend: 'archived', restore: 'published', archive: 'archived',
} as const;
const REVIEW_ALLOWED: Record<ExploreReviewRequest['action'], string[]> = {
  approve: ['pending_review', 'suspended'],
  request_changes: ['pending_review'],
  reject: ['pending_review'],
  suspend: ['approved'],
  restore: ['suspended'],
  archive: ['approved', 'suspended'],
};

export class ProductService {
  private async requireMerchantCatalogManager(userId: string, providerId: string, tx?: ProductTransaction) {
    const query = (tx ?? db).select({ id: providers.id }).from(providers)
      .innerJoin(providerMemberships, eq(providerMemberships.providerId, providers.id))
      .innerJoin(mobileUsers, eq(mobileUsers.id, providerMemberships.mobileUserId))
      .where(and(eq(providers.id, providerId), eq(providers.status, 'active'), eq(providers.listingReviewStatus, 'approved'),
        eq(providers.businessType, 'ECOMMERCE_SELLER'),
        eq(mobileUsers.id, userId), eq(mobileUsers.isActive, true), inArray(providerMemberships.role, ['owner', 'admin']))).limit(1);
    const [merchant] = await (tx ? query.for('share') : query);
    if (!merchant) throw appError('You cannot manage this catalog.', 'forbidden', 403);
  }

  async listMerchantCatalog(userId: string, providerId: string, cursor?: string) {
    await this.requireMerchantCatalogManager(userId, providerId);
    const position = cursor ? decodeReviewCursor(cursor, 'catalog') : null;
    const createdAt = sql`date_trunc('milliseconds', ${products.createdAt})`;
    const limit = 50;
    const rows = await db.select({ id: products.id, createdAt: products.createdAt }).from(products)
      .where(and(eq(products.authorProviderId, providerId), position
        ? sql`(${createdAt}, ${products.id}) < (${position.createdAt.toISOString()}::timestamptz, ${position.id}::uuid)`
        : undefined))
      .orderBy(desc(createdAt), desc(products.id)).limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      products: await Promise.all(page.map(row => this.getProductById(row.id))),
      nextCursor: rows.length > limit ? encodeReviewCursor(page[limit - 1]!) : null,
    };
  }

  async updateMerchantStock(userId: string, providerId: string, productId: string, request: ShopMerchantStockRequest) {
    await db.transaction(async tx => {
      await this.requireMerchantCatalogManager(userId, providerId, tx);
      const [product] = await tx.select().from(products)
        .where(and(eq(products.id, productId), eq(products.authorProviderId, providerId))).for('update');
      if (!product) throw appError('Product not found.', 'not_found', 404);
      if (product.status !== 'published' || product.reviewStatus !== 'approved') {
        throw appError('Open the product draft to edit pricing and stock.', 'invalid_status', 409);
      }
      // Checkout reservations decrement this same available count. A stale form
      // must not restore a unit that was sold or reserved in the meantime.
      if (request.expectedInventory !== product.inventory || request.expectedPrice !== product.price) {
        throw appError('Price or available stock changed. Refresh the catalog and try again.', 'stock_changed', 409);
      }
      await tx.update(products).set({
        price: request.price,
        inventory: request.inventory,
        compareAtPrice: product.compareAtPrice !== null && product.compareAtPrice >= request.price ? product.compareAtPrice : null,
        updatedAt: new Date(),
      }).where(eq(products.id, product.id));
    });
    return this.getProductById(productId);
  }

  async listCategories(includeUnpublished = false) {
    const rows = await db.select().from(productCategories)
      .where(includeUnpublished ? undefined : eq(productCategories.status, 'published'))
      .orderBy(productCategories.sortOrder, productCategories.name);
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description ?? undefined,
      imageUrl: row.imageUrl ?? undefined,
      sortOrder: row.sortOrder,
      status: row.status as 'draft' | 'published' | 'archived',
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async saveCategory(input: { name?: string; slug?: string; description?: string; imageUrl?: string; sortOrder?: number; status?: string }, id?: string) {
    let row;
    try {
    [row] = id
      ? await db.update(productCategories).set({ ...input, updatedAt: new Date() }).where(eq(productCategories.id, id)).returning()
      : await db.insert(productCategories).values(input as typeof productCategories.$inferInsert).returning();
    } catch (error) {
      const cause = error as { code?: string; cause?: { code?: string } };
      if ((cause.cause?.code ?? cause.code) === '23505') throw appError('A Shop category with this slug already exists', 'duplicate_category', 409);
      throw error;
    }
    if (!row) throw appError('Category not found', 'not_found', 404);
    return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  }

  private async validateCatalogProduct(categoryId: string, imageIds: string[], published: boolean) {
    const [category] = await db.select().from(productCategories).where(eq(productCategories.id, categoryId));
    if (!category || (published && category.status !== 'published')) throw appError('Choose a published Shop category before publishing', 'invalid_category', 400);
    if (published && imageIds.length === 0) throw appError('Add a product image before publishing', 'invalid_media', 400);
    if (!imageIds.length) return;
    const assets = await db.select().from(mediaAssets).where(inArray(mediaAssets.id, imageIds));
    if (new Set(imageIds).size !== imageIds.length || assets.length !== imageIds.length || assets.some(asset => asset.kind !== 'image' || asset.accessLevel !== 'public' || asset.processingStatus !== 'ready' || asset.deletedAt || asset.archivedAt || !['approved', 'not_required'].includes(asset.moderationStatus))) throw appError('Select ready, approved public images from Media Library', 'invalid_media', 400);
  }

  async createProduct(request: CreateProductRequest): Promise<Product> {
    await this.validateCatalogProduct(request.categoryId, request.imageIds ?? [], request.status === 'published');
    const row = await db.transaction(async tx => {
    const [created] = await tx.insert(products).values({
      categoryId: request.categoryId,
      slug: request.slug,
      name: request.name,
      description: request.description,
      price: request.price,
      compareAtPrice: request.compareAtPrice ?? null,
      inventory: request.inventory,
      status: request.status ?? 'draft',
      requestedVisibility: 'public',
      reviewStatus: request.status === 'published' ? 'approved' : 'draft',
      approvedAt: request.status === 'published' ? new Date() : null,
      metadata: request.metadata ?? null,
    }).returning();
    if (request.imageIds?.length) {
      await tx.insert(productImages).values(request.imageIds.map((mediaAssetId, index) => ({
        productId: created!.id, mediaAssetId, sortOrder: index,
      })));
    }
    return created!;
    });
    return this.getProductById(row.id);
  }

  async createUserProduct(ownerUserId: string, request: CreateUserProductRequest) {
    const owned = await resolveOwnedPublisher(ownerUserId, {
      id: request.publisherProfileId,
      type: request.publisherProfileType,
    });
    if (owned.ref.type === 'business') {
      const [seller] = await db.select({ id: providers.id }).from(providers).where(and(
        eq(providers.id, owned.ref.id), eq(providers.businessType, 'ECOMMERCE_SELLER'),
      ));
      if (!seller) throw appError('Only shop businesses can create a product catalogue.', 'business_type_mismatch', 403);
    }
    await mediaService.requireMobileContentAssets(ownerUserId, request.imageIds);
    const [duplicate] = await db.select({ id: products.id }).from(products).where(and(
      eq(products.ownerMobileUserId, ownerUserId),
      sql`lower(${products.name}) = lower(${request.name})`,
      sql`${products.reviewStatus} <> 'archived'`,
    )).limit(1);
    if (duplicate) throw appError('A matching product already exists', 'duplicate_product', 409);
    const [row] = await db.transaction(async tx => {
      const inserted = await tx.insert(products).values({
        categoryId: request.categoryId,
        slug: slugFor(request.name),
        name: request.name,
        description: request.description,
        price: request.price,
        compareAtPrice: request.compareAtPrice ?? null,
        inventory: request.inventory,
        status: 'draft',
        ownerMobileUserId: ownerUserId,
        ...authorColumnsFor(owned.ref),
        reviewStatus: 'draft',
        requestedVisibility: request.requestedVisibility,
        metadata: {
          condition: request.condition ?? 'used',
          tags: [...new Set(request.tags)],
          deliveryMethods: request.deliveryMethods,
          pickupDetails: request.pickupDetails ?? null,
          contact: request.contact,
        },
      }).returning();
      await tx.insert(productImages).values(request.imageIds.map((mediaAssetId, index) => ({
        productId: inserted[0]!.id, mediaAssetId, sortOrder: index,
      })));
      return inserted;
    });
    return this.getProductById(row!.id);
  }

  async getProduct(productId: string): Promise<Product | null> {
    return this.getProductById(productId);
  }

  private async canViewProduct(
    product: Product,
    userId: string,
    viewer?: PublisherRef,
  ) {
    if (product.ownerMobileUserId === userId) return true;
    if (product.publisherProfileType === 'business' && product.publisherProfileId) {
      const [shop] = await db.select({ id: providers.id }).from(providers).where(and(
        eq(providers.id, product.publisherProfileId), shopProviderVisibility(userId, viewer),
      )).limit(1);
      if (!shop) return false;
    }
    if (!product.publisherProfileId || !product.publisherProfileType) return product.status === 'published';
    const publisher = {
      id: product.publisherProfileId,
      type: product.publisherProfileType,
    } satisfies PublisherRef;
    if (!viewer || await profilesAreBlocked(viewer, publisher)) return false;
    if (product.reviewStatus === 'approved' && product.status === 'published') {
      return product.requestedVisibility === 'public'
        || await hasAcceptedFollow(viewer, publisher);
    }
    return product.reviewStatus === 'pending_review'
      && product.requestedVisibility === 'followers_only'
      && await hasAcceptedFollow(viewer, publisher);
  }

  async getProductForViewer(productId: string, userId: string, viewer?: PublisherRef) {
    const product = await this.getProductById(productId, userId);
    if (!(await this.canViewProduct(product, userId, viewer))) {
      throw appError('Product not found', 'not_found', 404);
    }
    return product;
  }

  async getProductBySlug(slug: string): Promise<Product | null> {
    const [row] = await db.select().from(products).where(eq(products.slug, slug));
    return row ? this.getProductById(row.id) : null;
  }

  private async getProductById(productId: string, viewerUserId?: string): Promise<Product> {
    const [row] = await db.select().from(products).where(eq(products.id, productId));
    if (!row) throw appError('Product not found', 'not_found', 404);
    const imageRows = await db.select({
      id: mediaAssets.id,
      kind: mediaAssets.kind,
      thumbnailUrl: mediaAssets.thumbnailUrl,
      alt: productImages.alt,
      sortOrder: productImages.sortOrder,
    }).from(productImages)
      .innerJoin(mediaAssets, eq(productImages.mediaAssetId, mediaAssets.id))
      .where(eq(productImages.productId, productId))
      .orderBy(productImages.sortOrder);
    const imageResults: Array<ProductImage | null> = await Promise.all(imageRows.map(async img => {
      const kind = img.kind === 'video' ? 'video' : 'image';
      const url = await mediaService.getAuthorizedContentDeliveryUrl(img.id, kind);
      return url ? ({
        id: img.id,
        url,
        ...(img.alt ? { alt: img.alt } : {}),
        sortOrder: img.sortOrder,
        kind,
        thumbnailUrl: img.thumbnailUrl,
      } satisfies ProductImage) : null;
    }));
    const images = imageResults.filter((item): item is ProductImage => item !== null);
    const publisherProfileId = row.authorProviderId ?? row.authorMobileUserId;
    const publisherProfileType = row.authorProviderId
      ? ('business' as const)
      : row.authorMobileUserId ? ('personal' as const) : null;
    const publisher = publisherProfileId && publisherProfileType
      ? await loadPublisher({ id: publisherProfileId, type: publisherProfileType })
      : null;
    const saves = viewerUserId ? await db.select({ id: exploreSaves.id }).from(exploreSaves).where(and(
      eq(exploreSaves.mobileUserId, viewerUserId),
      eq(exploreSaves.entityType, 'product'),
      eq(exploreSaves.entityId, productId),
    )).limit(1) : [];
    return this.productView(row, images, publisher, saves.length > 0);
  }

  private productView(row: ProductRow, images: ProductImage[], publisher: Product['publisher'], viewerHasSaved: boolean): Product {
    const publisherRef = publisherRefFromAuthor(row);
    return {
      id: row.id,
      categoryId: row.categoryId,
      slug: row.slug,
      name: row.name,
      description: row.description ?? undefined,
      price: row.price,
      compareAtPrice: row.compareAtPrice,
      inventory: row.inventory,
      images,
      status: row.status as Product['status'],
      ownerMobileUserId: row.ownerMobileUserId,
      publisherProfileId: publisherRef?.id ?? null,
      publisherProfileType: publisherRef?.type ?? null,
      publisher,
      reviewStatus: row.reviewStatus as Product['reviewStatus'],
      fulfillmentType: row.fulfillmentType,
      requestedVisibility: row.requestedVisibility as Product['requestedVisibility'],
      reviewReason: row.reviewReason,
      reviewVersion: row.reviewVersion,
      viewerHasSaved,
      metadata: row.metadata as Record<string, unknown> | undefined,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Format already-visible products in batches and omit private listing metadata. */
  async discoveryProducts(rows: Array<{ product: ProductRow; condition: 'new' | 'used' }>, viewerUserId: string) {
    if (!rows.length) return [];
    const ids = rows.map(({ product }) => product.id);
    const refs = rows.flatMap(({ product }) => {
      const ref = publisherRefFromAuthor(product);
      return ref ? [ref] : [];
    });
    const [imageRows, publishers, saves] = await Promise.all([
      db.select({
        productId: productImages.productId,
        id: mediaAssets.id,
        kind: mediaAssets.kind,
        thumbnailUrl: mediaAssets.thumbnailUrl,
        alt: productImages.alt,
        sortOrder: productImages.sortOrder,
      }).from(productImages)
        .innerJoin(mediaAssets, eq(productImages.mediaAssetId, mediaAssets.id))
        .where(and(inArray(productImages.productId, ids), inArray(mediaAssets.kind, ['image', 'video']),
          eq(mediaAssets.processingStatus, 'ready'), inArray(mediaAssets.moderationStatus, ['approved', 'not_required']),
          isNull(mediaAssets.deletedAt), isNull(mediaAssets.archivedAt)))
        .orderBy(productImages.sortOrder, productImages.id),
      loadPublishers(refs),
      db.select({ id: exploreSaves.entityId }).from(exploreSaves).where(and(
        eq(exploreSaves.mobileUserId, viewerUserId), eq(exploreSaves.entityType, 'product'), inArray(exploreSaves.entityId, ids),
      )),
    ]);
    const imagesByProduct = new Map<string, ProductImage[]>();
    const imageViews = await Promise.all(imageRows.map(async row => {
      const kind = row.kind === 'video' ? 'video' : 'image';
      // Older approved public products used private objects with signed delivery.
      const url = await mediaService.getAuthorizedContentDeliveryUrl(row.id, kind).catch(() => null);
      const image: ProductImage | null = url ? {
        id: row.id,
        url,
        kind,
        ...(row.alt ? { alt: row.alt } : {}),
        sortOrder: row.sortOrder,
        thumbnailUrl: row.thumbnailUrl,
      } : null;
      return { productId: row.productId, image };
    }));
    for (const { productId, image } of imageViews) {
      if (!image) continue;
      const existing = imagesByProduct.get(productId);
      if (existing) existing.push(image);
      else imagesByProduct.set(productId, [image]);
    }
    const savedIds = new Set(saves.map(save => save.id));
    return rows.map(({ product, condition }) => {
      const ref = publisherRefFromAuthor(product);
      const publisher = ref ? publishers.get(publisherKey(ref)) ?? null : null;
      const row = this.productView(product, imagesByProduct.get(product.id) ?? [], publisher, savedIds.has(product.id));
      return {
        ...row,
        reviewReason: null,
        metadata: { condition, isTestProduct: product.metadata?.isTestProduct === true },
      };
    });
  }

  async listProducts(options: {
    categoryId?: string;
    operatorOnly?: boolean;
    sellerOnly?: boolean;
    status?: string;
    reviewStatus?: string;
    ownerMobileUserId?: string;
    requestedVisibility?: string;
    search?: string;
    limit?: number;
    cursor?: string;
  } = {}): Promise<{ products: Product[]; nextCursor: string | null }> {
    const limit = Math.min(options.limit ?? 20, 100);
    const conditions = [];
    if (options.operatorOnly) conditions.push(isNull(products.ownerMobileUserId));
    if (options.sellerOnly) conditions.push(isNotNull(products.ownerMobileUserId));
    if (options.categoryId) conditions.push(eq(products.categoryId, options.categoryId));
    if (options.status) conditions.push(eq(products.status, options.status));
    if (options.reviewStatus) conditions.push(eq(products.reviewStatus, options.reviewStatus));
    if (options.ownerMobileUserId) conditions.push(eq(products.ownerMobileUserId, options.ownerMobileUserId));
    if (options.requestedVisibility) conditions.push(eq(products.requestedVisibility, options.requestedVisibility));
    if (options.cursor) conditions.push(lt(products.createdAt, new Date(options.cursor)));
    if (options.search) conditions.push(or(
      ilike(products.name, `%${options.search}%`),
      ilike(products.description, `%${options.search}%`),
    )!);
    const rows = await db.select().from(products)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(products.createdAt)).limit(limit + 1);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      products: await Promise.all(page.map(row => this.getProductById(row.id))),
      nextCursor: hasMore ? page[page.length - 1]!.createdAt.toISOString() : null,
    };
  }

  async listMine(ownerUserId: string) {
    return this.listProducts({ ownerMobileUserId: ownerUserId, limit: 100 });
  }

  async listExploreProducts(options: {
    userId: string;
    viewer: PublisherRef;
    categoryId?: string;
    search?: string;
    following?: boolean;
    maxPrice?: number;
    limit?: number;
  }) {
    const result = await this.listProducts({
      categoryId: options.categoryId,
      search: options.search,
      limit: Math.min((options.limit ?? 50) * 4, 100),
    });
    const visible: Product[] = [];
    for (const product of result.products) {
      if (options.maxPrice != null && product.price > options.maxPrice) continue;
      if (!(await this.canViewProduct(product, options.userId, options.viewer))) continue;
      if (options.following) {
        if (!product.publisherProfileId || !product.publisherProfileType) continue;
        const ref = {
          id: product.publisherProfileId,
          type: product.publisherProfileType,
        } satisfies PublisherRef;
        if (!(await hasAcceptedFollow(options.viewer, ref))) continue;
      }
      visible.push(product);
      if (visible.length >= (options.limit ?? 50)) break;
    }
    return { products: visible, nextCursor: null };
  }

  async updateUserProduct(ownerUserId: string, productId: string, request: UpdateUserProductRequest) {
    const [existing] = await db.select().from(products).where(and(
      eq(products.id, productId), eq(products.ownerMobileUserId, ownerUserId),
    ));
    if (!existing) throw appError('Product not found', 'not_found', 404);
    if (!USER_EDITABLE.has(existing.reviewStatus)) {
      throw appError('This product cannot be edited in its current state', 'invalid_status', 409);
    }
    if (existing.authorProviderId) {
      await resolveOwnedPublisher(ownerUserId, { id: existing.authorProviderId, type: 'business' });
    }
    if (request.imageIds) await mediaService.requireMobileContentAssets(ownerUserId, request.imageIds);
    const existingImages = request.imageIds ?? (await db.select({ id: productImages.mediaAssetId })
      .from(productImages).where(eq(productImages.productId, productId))).map(item => item.id);
    const previousMetadata = (existing.metadata ?? {}) as Record<string, unknown>;
    const previousContact = previousMetadata.contact as CreateUserProductRequest['contact'] | undefined;
    const candidate = CreateUserProductRequestSchema.safeParse({
      publisherProfileId: existing.authorProviderId ?? existing.authorMobileUserId ?? undefined,
      publisherProfileType: existing.authorProviderId ? 'business' : 'personal',
      categoryId: request.categoryId ?? existing.categoryId,
      name: request.name ?? existing.name,
      description: request.description ?? existing.description ?? '',
      price: request.price ?? existing.price,
      compareAtPrice: request.compareAtPrice !== undefined ? request.compareAtPrice : existing.compareAtPrice,
      inventory: request.inventory ?? existing.inventory,
      condition: request.condition,
      imageIds: existingImages,
      tags: request.tags ?? previousMetadata.tags ?? [],
      requestedVisibility: request.requestedVisibility ?? existing.requestedVisibility,
      deliveryMethods: request.deliveryMethods ?? previousMetadata.deliveryMethods ?? [],
      pickupDetails: request.pickupDetails !== undefined ? request.pickupDetails : previousMetadata.pickupDetails,
      contact: request.contact ?? previousContact,
    });
    if (!candidate.success) {
      throw appError(candidate.error.issues[0]?.message ?? 'Invalid product', 'invalid_product', 400);
    }
    const values: Record<string, unknown> = { updatedAt: new Date() };
    for (const key of ['categoryId', 'name', 'description', 'price', 'compareAtPrice', 'inventory', 'requestedVisibility'] as const) {
      if (request[key] !== undefined) values[key] = request[key];
    }
    const previous = previousMetadata;
    if (request.categoryId !== undefined || request.name !== undefined || request.description !== undefined ||
        request.deliveryMethods !== undefined) values.fulfillmentType = 'unclassified';
    if (request.condition !== undefined || request.tags !== undefined || request.deliveryMethods !== undefined || request.pickupDetails !== undefined || request.contact !== undefined) {
      values.metadata = {
        ...previous,
        ...(request.condition !== undefined ? { condition: request.condition } : {}),
        ...(request.tags !== undefined ? { tags: [...new Set(request.tags)] } : {}),
        ...(request.deliveryMethods !== undefined ? { deliveryMethods: request.deliveryMethods } : {}),
        ...(request.pickupDetails !== undefined ? { pickupDetails: request.pickupDetails } : {}),
        ...(request.contact !== undefined ? { contact: request.contact } : {}),
      };
    }
    await db.transaction(async tx => {
      const [updated] = await tx.update(products).set(values).where(and(
        eq(products.id, productId), eq(products.ownerMobileUserId, ownerUserId),
        eq(products.reviewStatus, existing.reviewStatus), eq(products.reviewVersion, existing.reviewVersion),
      )).returning({ id: products.id });
      if (!updated) throw appError('The product changed. Reload before editing it.', 'invalid_status', 409);
      if (request.imageIds) {
        await tx.delete(productImages).where(eq(productImages.productId, productId));
        await tx.insert(productImages).values(request.imageIds.map((mediaAssetId, index) => ({
          productId, mediaAssetId, sortOrder: index,
        })));
      }
    });
    return this.getProductById(productId);
  }

  async submitUserProduct(ownerUserId: string, productId: string) {
    const [existing] = await db.select().from(products).where(and(
      eq(products.id, productId), eq(products.ownerMobileUserId, ownerUserId),
    ));
    if (!existing) throw appError('Product not found', 'not_found', 404);
    if (!USER_EDITABLE.has(existing.reviewStatus)) throw appError('Product is already submitted', 'invalid_status', 409);
    if (existing.authorProviderId) {
      await resolveOwnedPublisher(ownerUserId, { id: existing.authorProviderId, type: 'business' });
    }
    const media = await db.select({ id: productImages.mediaAssetId }).from(productImages)
      .where(eq(productImages.productId, productId));
    if (!media.length) throw appError('Add at least one product image or video', 'media_required', 400);
    await mediaService.requireMobileContentAssets(ownerUserId, media.map(item => item.id));
    const [updated] = await db.update(products).set({
      reviewStatus: 'pending_review',
      reviewReason: null,
      reviewVersion: existing.reviewVersion + (existing.submittedAt ? 1 : 0),
      submittedAt: new Date(),
      updatedAt: new Date(),
    }).where(and(eq(products.id, productId), eq(products.ownerMobileUserId, ownerUserId),
      eq(products.reviewStatus, existing.reviewStatus), eq(products.reviewVersion, existing.reviewVersion))).returning();
    if (!updated) throw appError('The product changed. Reload before submitting it.', 'invalid_status', 409);
    await notificationService.notifyUser(ownerUserId, {
      type: 'explore_submission_received',
      title: 'Product submitted',
      body: `${existing.name} is now in review.`,
      data: { entityType: 'product', entityId: productId, status: 'pending_review' },
    }).catch(() => undefined);
    return this.getProductById(updated.id);
  }

  async archiveUserProduct(ownerUserId: string, productId: string) {
    const [existing] = await db.select().from(products).where(and(
      eq(products.id, productId), eq(products.ownerMobileUserId, ownerUserId),
    ));
    if (!existing) throw appError('Product not found', 'not_found', 404);
    if (!['approved', 'suspended'].includes(existing.reviewStatus)) {
      throw appError('Only an approved or suspended product can be archived', 'invalid_status', 409);
    }
    await db.update(products).set({
      reviewStatus: 'archived', status: 'archived', updatedAt: new Date(),
    }).where(eq(products.id, productId));
    return this.getProductById(productId);
  }

  async deleteUserProduct(ownerUserId: string, productId: string) {
    return this.deleteOrArchiveProduct(productId, ownerUserId);
  }

  async setSaved(userId: string, viewer: PublisherRef, productId: string, saved: boolean) {
    const product = await this.getProductForViewer(productId, userId, viewer);
    if (saved) {
      await db.insert(exploreSaves).values({
        mobileUserId: userId, entityType: 'product', entityId: productId,
      }).onConflictDoNothing();
    } else {
      await db.delete(exploreSaves).where(and(
        eq(exploreSaves.mobileUserId, userId),
        eq(exploreSaves.entityType, 'product'),
        eq(exploreSaves.entityId, productId),
      ));
    }
    return { ...product, viewerHasSaved: saved };
  }

  async listSaved(userId: string, viewer: PublisherRef) {
    const saves = await db.select({ id: exploreSaves.entityId }).from(exploreSaves).where(and(
      eq(exploreSaves.mobileUserId, userId),
      eq(exploreSaves.entityType, 'product'),
    )).orderBy(desc(exploreSaves.createdAt));
    const result: Product[] = [];
    for (const save of saves) {
      try {
        result.push(await this.getProductForViewer(save.id, userId, viewer));
      } catch (error) {
        if ((error as { status?: number }).status !== 404) throw error;
      }
    }
    return { products: result, nextCursor: null };
  }

  async reviewUserProduct(productId: string, request: ExploreReviewRequest, actor: { id: string; email: string }) {
    const [existing] = await db.select().from(products).where(eq(products.id, productId));
    if (!existing) throw appError('Product not found', 'not_found', 404);
    if (!existing.ownerMobileUserId) throw appError('This is an operator-managed catalog product', 'invalid_product', 409);
    if (!REVIEW_ALLOWED[request.action].includes(existing.reviewStatus)) {
      throw appError('Review action is not allowed from this status', 'invalid_status', 409);
    }
    const nextReview = REVIEW_STATUS[request.action];
    const nextStatus = REVIEW_PRODUCT_STATUS[request.action];
    await db.transaction(async tx => {
      const [updated] = await tx.update(products).set({
        reviewStatus: nextReview,
        status: nextStatus,
        reviewReason: request.reason ?? null,
        approvedAt: nextReview === 'approved' ? new Date() : existing.approvedAt,
        updatedAt: new Date(),
      }).where(and(
        eq(products.id, productId),
        eq(products.reviewStatus, existing.reviewStatus),
        eq(products.reviewVersion, existing.reviewVersion),
      )).returning({ id: products.id });
      if (!updated) throw appError('Product changed during review. Reload and try again.', 'invalid_status', 409);
      await tx.insert(auditLogs).values({
        actorId: actor.id,
        actorEmail: actor.email,
        action: `explore.product.${request.action}`,
        entityType: 'product',
        entityId: productId,
        metadata: {
          previousStatus: existing.reviewStatus,
          newStatus: nextReview,
          reviewVersion: existing.reviewVersion,
          reason: request.reason ?? null,
        },
      });
    });
    const type = request.action === 'approve' || request.action === 'restore'
      ? 'explore_approved'
      : request.action === 'request_changes'
        ? 'explore_changes_requested'
        : request.action === 'reject'
          ? 'explore_rejected'
          : request.action === 'suspend' ? 'explore_suspended' : 'status_update';
    await notificationService.notifyUser(existing.ownerMobileUserId, {
      type,
      title: `Product ${nextReview.replace('_', ' ')}`,
      body: request.reason ? `${existing.name}: ${request.reason}` : existing.name,
      data: { entityType: 'product', entityId: productId, status: nextReview },
    }).catch(() => undefined);
    return this.getProductById(productId);
  }

  async updateProduct(productId: string, request: UpdateProductRequest): Promise<Product> {
    const existing = await this.getProductById(productId);
    if (existing.ownerMobileUserId) throw appError('Use the review workflow for seller products', 'invalid_product', 409);
    await this.validateCatalogProduct(request.categoryId ?? existing.categoryId, request.imageIds ?? existing.images.map(image => image.id), (request.status ?? existing.status) === 'published');
    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    for (const key of ['categoryId', 'slug', 'name', 'description', 'price', 'compareAtPrice', 'inventory', 'status', 'metadata'] as const) {
      if (request[key] !== undefined) updateData[key] = request[key];
    }
    if (request.status) {
      updateData.reviewStatus = request.status === 'published' ? 'approved' : request.status === 'archived' ? 'archived' : 'draft';
      if (request.status === 'published') updateData.approvedAt = new Date();
    }
    const [row] = await db.update(products).set(updateData).where(eq(products.id, productId)).returning();
    if (!row) throw appError('Product not found', 'not_found', 404);
    if (request.imageIds !== undefined) {
      await db.transaction(async tx => {
        await tx.delete(productImages).where(eq(productImages.productId, productId));
        if (request.imageIds!.length) {
          await tx.insert(productImages).values(request.imageIds!.map((mediaAssetId, index) => ({ productId, mediaAssetId, sortOrder: index })));
        }
      });
    }
    return this.getProductById(productId);
  }

  async deleteProduct(productId: string) {
    return this.deleteOrArchiveProduct(productId);
  }

  private async deleteOrArchiveProduct(productId: string, ownerUserId?: string) {
    return db.transaction(async tx => {
      const [existing] = await tx.select({
        reviewStatus: products.reviewStatus,
        ownerMobileUserId: products.ownerMobileUserId,
      }).from(products)
        .where(and(eq(products.id, productId), ownerUserId ? eq(products.ownerMobileUserId, ownerUserId) : undefined))
        .for('update').limit(1);
      if (ownerUserId && !existing) throw appError('Product not found', 'not_found', 404);
      if (!ownerUserId && existing?.ownerMobileUserId) {
        throw appError('Use the review workflow for seller products', 'invalid_product', 409);
      }
      if (ownerUserId && ['approved', 'suspended'].includes(existing.reviewStatus)) {
        throw appError('Archive this product instead of deleting it', 'invalid_status', 409);
      }
      const [campaign] = await tx.select({ id: influencerOffers.id }).from(influencerOffers)
        .where(eq(influencerOffers.productId, productId)).limit(1);
      if (campaign) {
        await tx.update(products).set({
          status: 'archived', reviewStatus: 'archived', updatedAt: new Date(),
        }).where(eq(products.id, productId));
        return { archived: true as const };
      }

      await tx.delete(exploreSaves).where(and(
        eq(exploreSaves.entityType, 'product'), eq(exploreSaves.entityId, productId),
      ));
      await tx.delete(products).where(eq(products.id, productId));
      return { archived: false as const };
    });
  }

  async decrementInventory(productId: string, quantity: number, tx?: Pick<typeof db, 'select' | 'update'>): Promise<void> {
    const dbInstance = tx ?? db;
    const rows = await dbInstance.update(products).set({
      inventory: sql`${products.inventory} - ${quantity}`,
      updatedAt: new Date(),
    }).where(and(eq(products.id, productId), sql`${products.inventory} >= ${quantity}`))
      .returning({ id: products.id });
    if (!rows.length) {
      const [product] = await dbInstance.select({ id: products.id }).from(products).where(eq(products.id, productId));
      throw appError(
        product ? 'Insufficient inventory' : 'Product not found',
        product ? 'insufficient_inventory' : 'not_found',
        product ? 409 : 404,
      );
    }
  }
}

export const productService = new ProductService();
