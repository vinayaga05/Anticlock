import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  influencerCollaborations as collaborations,
  influencerDisputes as disputes,
  influencerMessages as messages,
  influencerOffers as offers,
  influencerProfiles as profiles,
  influencerPromotions as promotions,
  influencerReviews as reviews,
} from '../db/influencerSchema.js';
import { auditLogs, contentPosts, mediaAssets, mobileUserBlocks, mobileUsers, productImages, products, providerMemberships, providers } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import type { AuthClaims } from '../lib/auth.js';
import { mediaService } from '../media/MediaService.js';
import { exceedsClipDuration } from '../content/musicTracks.js';
import { notificationService } from '../notifications/NotificationService.js';
import { publishContentEvent } from '../realtime/contentEvents.js';
import { assertUsername } from '../usernames/UsernameService.js';
import { contentRequiresReview } from '../publishing/publisher.js';
import { canProfileViewContent } from '../social/ProfileFollowService.js';
import { collaborationOutcome, profileScore } from './profileScore.js';
import {
  expireInfluencerApplicationEvidence, requireApprovedInfluencer, requireApprovedInfluencerApplication,
} from './InfluencerApplicationService.js';

type Profile = typeof profiles.$inferSelect;
type Offer = typeof offers.$inferSelect;
type Promotion = typeof promotions.$inferSelect;
type Dispute = typeof disputes.$inferSelect;
type Review = typeof reviews.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Database = typeof db | Transaction;
type Role = 'influencer' | 'seller';
const disclosure = 'Affiliate · I may earn a commission from eligible purchases.';
const terms = {
  fundedBy: 'seller',
  calculation: 'Percentage of the item price after discounts, excluding shipping and tax.',
  payableAfter: 'Delivery, the applicable return window, and confirmed seller settlement funding.',
};
const notFound = (message: string) => new ApiError(404, 'not_found', message);
const conflict = (message: string) => new ApiError(409, 'invalid_status', message);
const forbidden = () => new ApiError(403, 'forbidden', 'You do not have access to this collaboration.');
const iso = (date: Date | null) => date?.toISOString() ?? null;

function shareUrl(id: string) {
  const base = process.env.INFLUENCER_PUBLIC_WEB_ORIGIN?.replace(/\/+$/, '') || 'https://site.anticlock.online';
  return `${base}/promotions/${id}`;
}

function eligibleProduct(product: typeof products.$inferSelect) {
  return product.status === 'published' && product.reviewStatus === 'approved' && product.requestedVisibility === 'public';
}

function offerStatus(offer: Offer, now = new Date()) {
  if (offer.status === 'ended' || offer.endsAt <= now) return 'ended';
  if (offer.status === 'paused') return 'paused';
  return offer.startsAt > now ? 'scheduled' : 'active';
}

function offerView(offer: Offer, sellerName: string, productTitle: string) {
  return {
    id: offer.id, businessId: offer.sellerProviderId, sellerName, productId: offer.productId, productTitle,
    commissionBps: offer.commissionBps, startsAt: offer.startsAt.toISOString(), endsAt: offer.endsAt.toISOString(),
    requirements: offer.requirements, status: offerStatus(offer), reason: offer.stateReason, moderationPaused: offer.pausedByAdmin, terms,
  };
}

async function profileView(profile: Profile) {
  const [photoUrl, portfolioVideoUrl, account] = await Promise.all([
    profile.photoMediaId ? mediaService.getPublicContentDeliveryUrl(profile.photoMediaId, 'image') : null,
    profile.portfolioMediaId ? mediaService.getPublicContentDeliveryUrl(profile.portfolioMediaId, 'video') : null,
    db.select({ location: mobileUsers.location }).from(mobileUsers)
      .where(eq(mobileUsers.id, profile.mobileUserId)).limit(1).then(rows => rows[0]),
  ]);
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName, photoUrl,
    bio: profile.bio, location: account?.location ?? null, categories: profile.categories, portfolioVideoUrl,
  };
}

async function draftView(promotion: Promotion, clipStatus?: string | null) {
  if (clipStatus === undefined && promotion.clipId) {
    const [clip] = await db.select({ status: contentPosts.status }).from(contentPosts).where(eq(contentPosts.id, promotion.clipId)).limit(1);
    clipStatus = clip?.status ?? null;
  }
  const videoUrl = promotion.mediaId && promotion.status !== 'removed'
    ? await mediaService.getPublicContentDeliveryUrl(promotion.mediaId, 'video')
    : null;
  return {
    id: promotion.id, mediaId: promotion.mediaId, caption: promotion.caption, status: promotion.status, reason: promotion.reason,
    clipId: promotion.clipId, clipStatus: clipStatus ?? null,
    shareUrl: promotion.status === 'published' && clipStatus === 'published' ? shareUrl(promotion.id) : null, disclosure, videoUrl,
  };
}

function reviewView(review: Review, sellerName: string) {
  return {
    id: review.id, collaborationId: review.collaborationId, rating: review.rating,
    communication: review.communication, contentQuality: review.contentQuality, reliability: review.reliability,
    body: review.body, sellerName, createdAt: review.createdAt.toISOString(),
  };
}

function disputeView(dispute: Dispute) {
  return {
    id: dispute.id, collaborationId: dispute.collaborationId, reason: dispute.reason, outcome: dispute.outcome,
    resolution: dispute.resolution, resolvedAt: iso(dispute.resolvedAt), createdAt: dispute.createdAt.toISOString(),
  };
}

function collaborationRows(executor: Database = db) {
  return executor
    .select({
      collaboration: collaborations, profile: profiles, offer: offers, seller: providers, product: products,
      promotion: promotions, dispute: disputes, review: reviews, clipStatus: contentPosts.status, clipReviewedAt: contentPosts.reviewedAt,
    })
    .from(collaborations)
    .innerJoin(profiles, eq(profiles.id, collaborations.influencerProfileId))
    .innerJoin(offers, eq(offers.id, collaborations.offerId))
    .innerJoin(providers, eq(providers.id, offers.sellerProviderId))
    .innerJoin(products, eq(products.id, offers.productId))
    .leftJoin(promotions, eq(promotions.collaborationId, collaborations.id))
    .leftJoin(contentPosts, eq(contentPosts.id, promotions.clipId))
    .leftJoin(disputes, eq(disputes.collaborationId, collaborations.id))
    .leftJoin(reviews, eq(reviews.collaborationId, collaborations.id))
    .$dynamic();
}
type CollaborationRow = Awaited<ReturnType<typeof collaborationRows>>[number];

function outcomeFor(row: CollaborationRow, now = new Date()) {
  return collaborationOutcome({
    status: row.collaboration.status,
    endsAt: row.offer.endsAt,
    pausedAt: row.offer.pausedAt,
    publishedAt: row.promotion?.publishedAt ?? null,
    removedAt: row.promotion?.removedAt ?? (row.clipStatus === "removed" ? row.clipReviewedAt : null),
    clipWasRemoved: Boolean(row.promotion?.clipId && row.clipStatus !== 'published'),
    dispute: row.dispute,
  }, now);
}

async function collaborationView(row: CollaborationRow, role: Role) {
  const outcome = outcomeFor(row);
  return {
    id: row.collaboration.id, offer: offerView(row.offer, row.seller.name, row.product.name), status: row.collaboration.status,
    reason: row.collaboration.reason, profile: await profileView(row.profile),
    promotion: row.promotion ? await draftView(row.promotion, row.clipStatus) : null,
    outcome, canReview: role === 'seller' && outcome === 'completed' && !row.review,
    dispute: row.dispute ? disputeView(row.dispute) : null,
    review: row.review && !row.review.hiddenAt ? reviewView(row.review, row.seller.name) : null,
  };
}

async function ownerProfile(ownerId: string, executor: Database = db) {
  const [profile] = await executor.select({ profile: profiles }).from(profiles)
    .innerJoin(mobileUsers, and(eq(mobileUsers.id, profiles.mobileUserId), eq(mobileUsers.isActive, true)))
    .where(eq(profiles.mobileUserId, ownerId)).limit(1);
  return profile?.profile ?? null;
}

async function requireSeller(userId: string, businessId: string, executor: Database = db) {
  const [seller] = await executor.select({ seller: providers }).from(providers)
    .innerJoin(providerMemberships, eq(providerMemberships.providerId, providers.id))
    .innerJoin(mobileUsers, and(eq(mobileUsers.id, providers.mobileUserId), eq(mobileUsers.isActive, true)))
    .where(and(eq(providers.id, businessId), eq(providers.status, 'active'), eq(providerMemberships.mobileUserId, userId),
      inArray(providerMemberships.role, ['owner', 'admin'])))
    .limit(1);
  if (!seller) throw new ApiError(403, 'forbidden', 'An active seller owner or admin is required.');
  return seller.seller;
}

async function requireCollaboration(executor: Database, id: string, userId: string, role?: Role) {
  const [row] = await collaborationRows(executor).where(eq(collaborations.id, id)).limit(1);
  if (!row) throw notFound('Collaboration not found.');
  const isInfluencer = row.profile.mobileUserId === userId;
  if (role === 'influencer' && !isInfluencer) throw forbidden();
  const actorRole = role ?? (isInfluencer ? 'influencer' : 'seller');
  if (actorRole === 'seller') await requireSeller(userId, row.seller.id, executor);
  else await requireApprovedInfluencerApplication(userId, executor);
  return { row, role: actorRole };
}

async function requireReadyMedia(ownerId: string, mediaId: string, kind: 'image' | 'video') {
  const { state } = await mediaService.inspectMobileContentAssets(ownerId, [mediaId]);
  if (state === 'pending') throw new ApiError(409, 'media_processing', 'The upload is still processing. Try again shortly.');
  const { assets } = await mediaService.requireMobileContentAssets(ownerId, [mediaId], null, 'public');
  const asset = assets[0];
  if (!asset || asset.kind !== kind) throw new ApiError(400, 'invalid_media', `Choose a ready ${kind} upload.`);
  if (kind === 'video' && exceedsClipDuration(asset.durationMs)) {
    throw new ApiError(400, 'clip_too_long', 'Videos can be up to 3 minutes long.');
  }
  return asset;
}

function notify(userId: string, title: string, body: string, collaborationId: string, idempotencyKey?: string, sellerBusinessId?: string) {
  return notificationService.notifyUser(userId, {
    type: 'system', title, body, idempotencyKey,
    data: { feature: 'influencer', collaborationId, ...(sellerBusinessId ? { businessId: sellerBusinessId, role: 'seller' } : { role: 'influencer' }) },
  }).catch(error => { console.error('[influencer-notification]', error); });
}

async function scoreFor(profileId: string) {
  const all = await collaborationRows().where(and(eq(collaborations.influencerProfileId, profileId), eq(collaborations.status, 'approved')));
  return profileScore(all.map(row => ({ sellerId: row.seller.id, outcome: outcomeFor(row) })));
}

export async function getMyInfluencerProfile(ownerId: string) {
  const profile = await ownerProfile(ownerId);
  return profile ? { profile: await profileView(profile), score: await scoreFor(profile.id) } : { profile: null, score: null };
}

export async function saveProfile(ownerId: string, input: {
  username: string; displayName: string; photoMediaId?: string; bio: string; categories: string[]; portfolioMediaId?: string | null;
}) {
  await requireApprovedInfluencerApplication(ownerId);
  const username = assertUsername(input.username);
  if (input.photoMediaId) await requireReadyMedia(ownerId, input.photoMediaId, 'image');
  if (input.portfolioMediaId) await requireReadyMedia(ownerId, input.portfolioMediaId, 'video');
  try {
    const profile = await db.transaction(async tx => {
      const [active] = await tx.select({ id: mobileUsers.id }).from(mobileUsers)
        .where(and(eq(mobileUsers.id, ownerId), eq(mobileUsers.isActive, true))).for('update').limit(1);
      if (!active) throw new ApiError(403, 'forbidden', 'An active mobile account is required.');
      await requireApprovedInfluencerApplication(ownerId, tx);
      const existing = await ownerProfile(ownerId, tx);
      const photoMediaId = input.photoMediaId ?? existing?.photoMediaId;
      if (!photoMediaId) throw new ApiError(400, 'photo_required', 'Add a profile photo.');
      const values = {
        username, displayName: input.displayName, photoMediaId, bio: input.bio, categories: [...new Set(input.categories)],
        portfolioMediaId: input.portfolioMediaId === undefined ? existing?.portfolioMediaId ?? null : input.portfolioMediaId,
        updatedAt: new Date(),
      };
      const [saved] = existing
        ? await tx.update(profiles).set(values).where(eq(profiles.id, existing.id)).returning()
        : await tx.insert(profiles).values({ mobileUserId: ownerId, ...values }).returning();
      return saved;
    });
    return { profile: await profileView(profile), score: await scoreFor(profile.id) };
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    if (e.code === '23505' || e.cause?.code === '23505') {
      throw new ApiError(409, 'USERNAME_TAKEN', 'This username is already taken.');
    }
    throw error;
  }
}

function offerRows(executor: Database = db) {
  return executor.select({ offer: offers, seller: providers, product: products }).from(offers)
    .innerJoin(providers, eq(providers.id, offers.sellerProviderId))
    .innerJoin(products, eq(products.id, offers.productId))
    .$dynamic();
}

export async function listOffers(userId: string, role: Role, businessId?: string) {
  if (role === 'seller') {
    if (!businessId) throw new ApiError(400, 'validation_error', 'Choose a business.');
    await requireSeller(userId, businessId);
  } else {
    await requireApprovedInfluencer(userId);
  }
  const rows = await offerRows().where(role === 'seller' && businessId
    ? eq(offers.sellerProviderId, businessId)
    : and(eq(offers.status, 'active'), gt(offers.endsAt, new Date()), eq(providers.status, 'active'),
        sql`EXISTS (SELECT 1 FROM mobile_users owner WHERE owner.id = ${providers.mobileUserId} AND owner.is_active)`,
        eq(products.status, 'published'), eq(products.reviewStatus, 'approved'), eq(products.requestedVisibility, 'public')))
    .orderBy(desc(offers.createdAt)).limit(100);
  return rows.map(row => offerView(row.offer, row.seller.name, row.product.name));
}

export async function createOffer(userId: string, input: {
  businessId: string; productId: string; commissionBps: number; startsAt: Date; endsAt: Date; requirements: string;
}) {
  const seller = await requireSeller(userId, input.businessId);
  if (input.startsAt >= input.endsAt || input.endsAt <= new Date()) {
    throw new ApiError(400, 'validation_error', 'Choose campaign dates that end after the start and are still in the future.');
  }
  return db.transaction(async tx => {
    const [product] = await tx.select().from(products)
      .where(and(eq(products.id, input.productId), eq(products.authorProviderId, seller.id))).for('share').limit(1);
    if (!product || !eligibleProduct(product)) throw notFound('Choose an approved public product from your business.');
    const [offer] = await tx.insert(offers).values({
      sellerProviderId: seller.id, productId: product.id, commissionBps: input.commissionBps,
      startsAt: input.startsAt, endsAt: input.endsAt, requirements: input.requirements,
    }).returning();
    return offerView(offer, seller.name, product.name);
  });
}

async function audit(tx: Transaction, actor: AuthClaims, action: string, entityId: string, reason: string) {
  await tx.insert(auditLogs).values({
    actorId: actor.sub, actorEmail: actor.email, action, entityType: 'influencer', entityId, metadata: { reason },
  });
}

export async function changeOfferState(
  id: string, actor: AuthClaims, action: 'pause' | 'resume', reason?: string,
) {
  const now = new Date();
  const result = await db.transaction(async tx => {
    const [locked] = await tx.select().from(offers).where(eq(offers.id, id)).for('update').limit(1);
    if (!locked) throw notFound('Offer not found.');
    const [row] = await offerRows(tx).where(eq(offers.id, id)).limit(1);
    const isAdmin = actor.kind === 'admin';
    if (!isAdmin) await requireSeller(actor.sub, row.seller.id, tx);
    const desired = action === 'pause' ? 'paused' : 'active';
    if (offerStatus(row.offer, now) === 'ended') throw conflict('This campaign ended.');
    if (!isAdmin && row.offer.pausedByAdmin) throw conflict('Knock must lift this moderation pause.');
    const pausedByAdmin = action === 'pause' && isAdmin;
    if (row.offer.status === desired && row.offer.pausedByAdmin === pausedByAdmin) return { ...row, changed: false };
    const [offer] = await tx.update(offers).set({
      status: desired, stateReason: reason ?? null, pausedByAdmin, updatedAt: now,
      pausedAt: desired === 'paused' ? row.offer.pausedAt ?? now : null,
    }).where(eq(offers.id, id)).returning();
    if (!offer) throw conflict('The campaign changed. Refresh and try again.');
    if (actor.kind !== 'mobile') await audit(tx, actor, `influencer.offer.${action}`, id, reason ?? '');
    return { ...row, offer, changed: true };
  });
  if (result.changed && action === 'pause') {
    const members = await db.select({ uid: profiles.mobileUserId, id: collaborations.id }).from(collaborations)
      .innerJoin(profiles, eq(profiles.id, collaborations.influencerProfileId))
      .where(and(eq(collaborations.offerId, id), inArray(collaborations.status, ['approved', 'applied', 'invited'])));
    await Promise.all(members.map(member => notify(member.uid, 'Campaign paused', reason ?? result.product.name, member.id)));
  }
  return offerView(result.offer, result.seller.name, result.product.name);
}

export async function listCollaborations(userId: string, role: Role, businessId?: string) {
  const profile = role === 'influencer' ? await requireApprovedInfluencer(userId) : null;
  if (role === 'seller') {
    if (!businessId) throw new ApiError(400, 'validation_error', 'Choose a business.');
    await requireSeller(userId, businessId);
  }
  const rows = await collaborationRows().where(profile
    ? eq(collaborations.influencerProfileId, profile.id)
    : eq(offers.sellerProviderId, businessId!)).orderBy(desc(collaborations.createdAt)).limit(100);
  return Promise.all(rows.map(row => collaborationView(row, role)));
}

export async function startCollaboration(userId: string, offerId: string, inviteUsername?: string) {
  const result = await db.transaction(async tx => {
    // A pause or expiry has to win before any later application/invitation.
    const [locked] = await tx.select().from(offers).where(eq(offers.id, offerId)).for('update').limit(1);
    if (!locked) throw notFound('Offer not found.');
    const [row] = await offerRows(tx).where(eq(offers.id, offerId)).limit(1);
    if (!row || row.seller.status !== 'active' || !eligibleProduct(row.product)) throw notFound('Offer not found.');
    if (!['scheduled', 'active'].includes(offerStatus(row.offer))) throw conflict('This campaign is closed.');
    if (inviteUsername) await requireSeller(userId, row.seller.id, tx);
    const profile = inviteUsername ? await findPublicProfile(inviteUsername, tx) : await requireApprovedInfluencer(userId, tx);
    if (!profile) throw notFound('Influencer not found.');
    if (inviteUsername) await requireApprovedInfluencerApplication(profile.mobileUserId, tx);
    if (profile.mobileUserId === row.seller.mobileUserId || (inviteUsername && profile.mobileUserId === userId)) {
      throw new ApiError(403, 'self_collaboration', 'Choose a separate seller and influencer.');
    }
    const [collaboration] = await tx.insert(collaborations).values({
      offerId, influencerProfileId: profile.id, status: inviteUsername ? 'invited' : 'applied',
    }).onConflictDoNothing().returning();
    const [item] = await collaborationRows(tx)
      .where(and(eq(collaborations.offerId, offerId), eq(collaborations.influencerProfileId, profile.id))).limit(1);
    return { item, created: Boolean(collaboration) };
  });
  const { item } = result;
  if (result.created) {
    await notify(inviteUsername ? item.profile.mobileUserId : item.seller.mobileUserId,
      inviteUsername ? 'Campaign invitation received' : 'New campaign application', item.product.name, item.collaboration.id,
      `collaboration-created:${item.collaboration.id}`, inviteUsername ? undefined : item.seller.id);
  }
  return collaborationView(item, inviteUsername ? 'seller' : 'influencer');
}

export async function changeCollaboration(
  userId: string, id: string, action: 'approve' | 'decline' | 'accept', reason?: string, requestRole?: Role,
) {
  const expectedRole = action === 'approve' ? 'seller' : action === 'accept' ? 'influencer' : requestRole;
  const result = await db.transaction(async tx => {
    const { row, role } = await requireCollaboration(tx, id, userId, expectedRole);
    const [offer] = await tx.select().from(offers).where(eq(offers.id, row.offer.id)).for('update').limit(1);
    const desired = action === 'decline' ? 'declined' : 'approved';
    if (row.collaboration.status === desired) return { row, role, changed: false };
    if (!['scheduled', 'active'].includes(offerStatus(offer))) throw conflict('This campaign is closed.');
    if (action === 'decline'
      ? !['applied', 'invited'].includes(row.collaboration.status)
      : row.collaboration.status !== (action === 'approve' ? 'applied' : 'invited')) {
      throw conflict('This collaboration cannot be changed.');
    }
    const [updated] = await tx.update(collaborations).set({
      status: desired, reason: reason ?? null, approvedAt: desired === 'approved' ? new Date() : null, updatedAt: new Date(),
    }).where(and(eq(collaborations.id, id), eq(collaborations.status, row.collaboration.status))).returning();
    if (!updated) throw conflict('The collaboration changed. Refresh and try again.');
    return { row: { ...row, collaboration: updated }, role, changed: true };
  });
  if (result.changed) {
    await notify(result.role === 'seller' ? result.row.profile.mobileUserId : result.row.seller.mobileUserId,
      result.row.collaboration.status === 'approved' ? 'Collaboration approved' : 'Collaboration declined',
      reason ?? result.row.product.name, id, undefined, result.role === 'influencer' ? result.row.seller.id : undefined);
  }
  return collaborationView(result.row, result.role);
}

export async function savePromotion(userId: string, collaborationId: string, input: { mediaId: string; caption: string }) {
  await requireReadyMedia(userId, input.mediaId, 'video');
  return db.transaction(async tx => {
    const { row } = await requireCollaboration(tx, collaborationId, userId, 'influencer');
    const [offer] = await tx.select().from(offers).where(eq(offers.id, row.offer.id)).for('update').limit(1);
    if (row.collaboration.status !== 'approved' || !['scheduled', 'active'].includes(offerStatus(offer))) {
      throw conflict('An approved, open collaboration is required.');
    }
    const values = { ...input, status: 'draft' as const, reason: null, updatedAt: new Date() };
    const [promotion] = await tx.insert(promotions).values({ collaborationId, ...values })
      .onConflictDoUpdate({
        target: promotions.collaborationId,
        set: values,
        setWhere: inArray(promotions.status, ['draft', 'changes_requested']),
      }).returning();
    if (!promotion) throw conflict('This promotion is under review or already published.');
    return draftView(promotion);
  });
}

async function promotionCollaborationId(id: string) {
  const [promotion] = await db.select({ id: promotions.collaborationId }).from(promotions).where(eq(promotions.id, id)).limit(1);
  if (!promotion) throw notFound('Promotion not found.');
  return promotion.id;
}

export async function changePromotion(
  userId: string, id: string, action: 'submit' | 'approve' | 'request_changes' | 'publish', reason?: string,
) {
  const collaborationId = await promotionCollaborationId(id);
  const role = action === 'approve' || action === 'request_changes' ? 'seller' : 'influencer';
  const { row: initial } = await requireCollaboration(db, collaborationId, userId, role);
  const mediaId = initial.promotion?.mediaId;
  if (!mediaId) throw conflict('Upload a video before continuing.');
  const media = action === 'submit' || action === 'publish'
    ? await requireReadyMedia(userId, mediaId, 'video')
    : null;
  const expected = action === 'submit' ? 'draft' : action === 'publish' ? 'approved' : 'submitted';
  const status = action === 'submit' ? 'submitted' : action === 'request_changes' ? 'changes_requested' : action === 'publish' ? 'published' : 'approved';
  const result = await db.transaction(async tx => {
    const [offer] = await tx.select().from(offers).where(eq(offers.id, initial.offer.id)).for('update').limit(1);
    if (role === 'influencer') await requireApprovedInfluencerApplication(userId, tx);
    const [promotion] = await tx.select().from(promotions).where(eq(promotions.id, id)).for('update').limit(1);
    if (!promotion || promotion.mediaId !== mediaId || promotion.caption !== initial.promotion?.caption ||
      promotion.updatedAt.getTime() !== initial.promotion.updatedAt.getTime()) {
      throw conflict('This promotion changed. Refresh and try again.');
    }
    if (promotion.status === status) return { promotion, published: false, changed: false };
    const now = new Date();
    const state = offerStatus(offer, now);
    if (initial.collaboration.status !== 'approved' || (action === 'publish' ? state !== 'active' : !['scheduled', 'active'].includes(state))) {
      throw conflict('This campaign is closed or has not started.');
    }
    if (!eligibleProduct(initial.product) || initial.seller.status !== 'active') throw conflict('This product is no longer eligible.');
    if (promotion.status !== expected) throw conflict('This promotion cannot be changed at its current stage.');
    let clipId: string | undefined;
    const clipStatus = contentRequiresReview() ? 'pending_review' : 'published';
    if (action === 'publish' && media) {
      const [created] = await tx.insert(contentPosts).values({
        createdByMobileUserId: userId, authorInfluencerProfileId: initial.profile.id,
        format: 'clip', mediaType: 'video', caption: promotion.caption, mediaIds: [mediaId],
        duplicateClusterId: media.checksumSha256 ?? mediaId, visibility: 'public', status: clipStatus, publishedAt: now,
      }).returning({ id: contentPosts.id });
      clipId = created.id;
    }
    const [updated] = await tx.update(promotions).set({
      status, reason: action === 'request_changes' ? reason : null, updatedAt: now,
      ...(clipId ? { clipId, publishedAt: clipStatus === "published" ? now : null } : {}),
    }).where(eq(promotions.id, id)).returning();
    return { promotion: updated, published: Boolean(clipId) && clipStatus === 'published', changed: true };
  });
  if (result.published) {
    void publishContentEvent({
      type: 'post.published', postId: result.promotion.clipId!, format: 'clip',
      publisherProfileType: 'influencer', publisherProfileId: initial.profile.id,
      at: result.promotion.publishedAt!.toISOString(),
    });
  }
  if (result.changed && action !== 'publish') {
    const title = action === 'submit' ? 'Promotion submitted for review' : action === 'approve' ? 'Promotion approved' : 'Promotion needs changes';
    await notify(role === 'seller' ? initial.profile.mobileUserId : initial.seller.mobileUserId,
      title, reason ?? initial.product.name, collaborationId, undefined, role === 'influencer' ? initial.seller.id : undefined);
  }
  return draftView(result.promotion);
}

async function findPublicProfile(username: string, executor: Database = db) {
  const [row] = await executor.select({ profile: profiles }).from(profiles)
    .innerJoin(mobileUsers, and(eq(mobileUsers.id, profiles.mobileUserId), eq(mobileUsers.isActive, true)))
    .where(eq(profiles.username, assertUsername(username))).limit(1);
  return row?.profile ?? null;
}

const publicPromotionConditions = and(
  eq(promotions.status, 'published'), eq(collaborations.status, 'approved'), eq(contentPosts.status, 'published'),
  eq(contentPosts.visibility, 'public'),
  sql`EXISTS (SELECT 1 FROM mobile_users author WHERE author.id = ${profiles.mobileUserId} AND author.is_active)`,
);

function publicPromotionRows() {
  return db.select({
    promotion: promotions, profile: profiles, offer: offers, product: products, seller: providers,
    media: mediaAssets,
    sellerActive: sql<boolean>`EXISTS (SELECT 1 FROM mobile_users owner WHERE owner.id = ${providers.mobileUserId} AND owner.is_active)`,
  }).from(promotions)
    .innerJoin(collaborations, eq(promotions.collaborationId, collaborations.id))
    .innerJoin(profiles, eq(collaborations.influencerProfileId, profiles.id))
    .innerJoin(offers, eq(collaborations.offerId, offers.id))
    .innerJoin(providers, eq(offers.sellerProviderId, providers.id))
    .innerJoin(products, eq(offers.productId, products.id))
    .innerJoin(contentPosts, eq(promotions.clipId, contentPosts.id))
    .innerJoin(mediaAssets, and(
      eq(promotions.mediaId, mediaAssets.id), eq(mediaAssets.accessLevel, 'public'),
      eq(mediaAssets.processingStatus, 'ready'), isNull(mediaAssets.deletedAt), isNull(mediaAssets.archivedAt),
      inArray(mediaAssets.moderationStatus, ['approved', 'not_required']),
    ))
    .$dynamic();
}
type PublicPromotionRow = Awaited<ReturnType<typeof publicPromotionRows>>[number];

function promotionCard(row: PublicPromotionRow) {
  const active = offerStatus(row.offer) === 'active' && row.seller.status === 'active' && row.sellerActive
    && row.product.authorProviderId === row.seller.id && eligibleProduct(row.product);
  return {
    id: row.promotion.id, username: row.profile.username, productId: row.product.id,
    active, disclosure, shareUrl: shareUrl(row.promotion.id),
  };
}

export async function promotionCardsForClips(clipIds: string[]) {
  if (!clipIds.length) return new Map<string, ReturnType<typeof promotionCard>>();
  const rows = await publicPromotionRows().where(and(publicPromotionConditions, inArray(promotions.clipId, clipIds)));
  return new Map(rows.map(row => [row.promotion.clipId!, promotionCard(row)]));
}

async function publicPromotionView(row: PublicPromotionRow) {
  const productMedia = await db.select({ id: productImages.mediaAssetId }).from(productImages)
    .innerJoin(mediaAssets, and(eq(mediaAssets.id, productImages.mediaAssetId), eq(mediaAssets.kind, 'image')))
    .where(eq(productImages.productId, row.product.id)).orderBy(asc(productImages.sortOrder)).limit(1);
  const [videoUrl, productImageUrl, videoMetadata] = await Promise.all([
    mediaService.getPublicContentDeliveryUrl(row.media.id, 'video'),
    productMedia[0] && eligibleProduct(row.product)
      ? mediaService.getPublicContentDeliveryUrl(productMedia[0].id, 'image')
      : null,
    mediaService.getPublicContentMediaMetadata(row.media.id, 'video'),
  ]);
  if (!videoUrl) return null;
  return {
    ...promotionCard(row), caption: row.promotion.caption, displayName: row.profile.displayName,
    productTitle: eligibleProduct(row.product) ? row.product.name : 'Unavailable product', productImageUrl,
    productAvailable: eligibleProduct(row.product) && row.sellerActive && row.seller.status === 'active'
      && row.product.authorProviderId === row.seller.id && row.product.inventory > 0,
    clipId: row.promotion.clipId, videoUrl, posterUrl: videoMetadata?.posterUrl ?? null,
    playbackType: videoMetadata?.storageProvider === 'stream' ? 'hls' : 'mp4',
  };
}

async function canViewPublicIdentity(profile: Profile, viewerId?: string) {
  if (!viewerId || profile.mobileUserId === viewerId) return true;
  const [legacyBlock] = await db.select({ id: mobileUserBlocks.id }).from(mobileUserBlocks).where(or(
    and(eq(mobileUserBlocks.blockerMobileUserId, viewerId), eq(mobileUserBlocks.blockedMobileUserId, profile.mobileUserId)),
    and(eq(mobileUserBlocks.blockerMobileUserId, profile.mobileUserId), eq(mobileUserBlocks.blockedMobileUserId, viewerId)),
  )).limit(1);
  return !legacyBlock && canProfileViewContent({ type: 'personal', id: viewerId }, { type: 'influencer', id: profile.id });
}

export async function getPublicPromotion(id: string, viewerId?: string) {
  const [row] = await publicPromotionRows().where(and(publicPromotionConditions, eq(promotions.id, id))).limit(1);
  const promotion = row && await canViewPublicIdentity(row.profile, viewerId) && await publicPromotionView(row);
  if (!promotion) throw notFound('Promotion not found.');
  return promotion;
}

export async function getPublicProfile(username: string, viewerId?: string) {
  const profile = await findPublicProfile(username);
  if (!profile || !await canViewPublicIdentity(profile, viewerId)) throw notFound('Influencer not found.');
  const [publicProfile, rows, score, recentReviews, ratingRows] = await Promise.all([
    profileView(profile),
    publicPromotionRows().where(and(publicPromotionConditions, eq(profiles.id, profile.id)))
      .orderBy(desc(promotions.publishedAt)).limit(50),
    scoreFor(profile.id),
    collaborationRows().where(and(eq(profiles.id, profile.id), isNull(reviews.hiddenAt), sql`${reviews.id} IS NOT NULL`))
      .orderBy(desc(reviews.createdAt)).limit(50),
    db.select({
      count: sql<number>`count(*)::int`, average: sql<number>`round(avg(${reviews.rating}), 1)::float8`,
    }).from(reviews).innerJoin(collaborations, eq(reviews.collaborationId, collaborations.id))
      .where(and(eq(collaborations.influencerProfileId, profile.id), isNull(reviews.hiddenAt))),
  ]);
  return {
    profile: publicProfile,
    promotions: (await Promise.all(rows.map(publicPromotionView))).filter(item => item !== null),
    reviews: recentReviews.map(row => reviewView(row.review!, row.seller.name)),
    rating: ratingRows[0].average, reviewCount: ratingRows[0].count,
    score: { status: score.status, percent: score.percent, sampleSize: score.sampleSize, sellerCount: score.sellerCount },
  };
}

export async function submitReview(
  userId: string, id: string, input: { rating: number; communication: number; contentQuality: number; reliability: number; body?: string },
) {
  return db.transaction(async tx => {
    await tx.select({ id: collaborations.id }).from(collaborations).where(eq(collaborations.id, id)).for('update').limit(1);
    const { row } = await requireCollaboration(tx, id, userId, 'seller');
    if (outcomeFor(row) !== 'completed') throw conflict('Review is available after a collaboration is completed.');
    if (row.review) throw conflict('This collaboration already has a review.');
    const [review] = await tx.insert(reviews).values({ collaborationId: id, ...input }).returning();
    return reviewView(review, row.seller.name);
  });
}

export async function openDispute(userId: string, id: string, reason: string, requestRole?: Role) {
  const result = await db.transaction(async tx => {
    await tx.select({ id: collaborations.id }).from(collaborations).where(eq(collaborations.id, id)).for('update').limit(1);
    const { row, role } = await requireCollaboration(tx, id, userId, requestRole);
    if (row.collaboration.status !== 'approved') throw conflict('Only approved collaborations can be disputed.');
    if (row.dispute) return { row, role, dispute: row.dispute, created: false };
    const [dispute] = await tx.insert(disputes).values({ collaborationId: id, openedByMobileUserId: userId, reason }).returning();
    return { row, role, dispute, created: true };
  });
  if (result.created) await notify(result.role === 'seller' ? result.row.profile.mobileUserId : result.row.seller.mobileUserId,
    'Collaboration dispute opened', result.row.product.name, id, `dispute-open:${result.dispute.id}`,
    result.role === 'influencer' ? result.row.seller.id : undefined);
  return disputeView(result.dispute);
}

export async function listMessages(userId: string, id: string, role: Role, before?: Date) {
  await requireCollaboration(db, id, userId, role);
  const rows = await db.select().from(messages).where(and(eq(messages.collaborationId, id),
    before ? sql`${messages.createdAt} < ${before.toISOString()}::timestamptz` : undefined))
    .orderBy(desc(messages.createdAt), desc(messages.id)).limit(101);
  const page = rows.slice(0, 100);
  return { messages: page.reverse(), nextBefore: rows.length > 100 ? iso(rows[99].createdAt) : null };
}

export async function sendMessage(userId: string, id: string, role: Role, message: string) {
  const { row, created } = await db.transaction(async tx => {
    const { row } = await requireCollaboration(tx, id, userId, role);
    const [created] = await tx.insert(messages).values({ collaborationId: id, senderRole: role, message }).returning();
    return { row, created };
  });
  await notify(role === 'seller' ? row.profile.mobileUserId : row.seller.mobileUserId,
    'New collaboration message', row.product.name, id, `collaboration-message:${created.id}`,
    role === 'influencer' ? row.seller.id : undefined);
  return created;
}

export async function notifyInfluencerClipModeration(clipId: string, decision: 'approve' | 'reject', note?: string) {
  const [row] = await collaborationRows().where(eq(promotions.clipId, clipId)).limit(1);
  if (!row) return;
  await notify(row.profile.mobileUserId,
    decision === 'approve' ? 'Promotion published' : 'Knock requested changes to your promotion',
    note ?? row.product.name, row.collaboration.id, `promotion-moderation:${clipId}:${decision}`);
}

export async function influencerAdminOverview() {
  const [allOffers, allPromotions, allReviews, allDisputes] = await Promise.all([
    offerRows().orderBy(desc(offers.createdAt)).limit(100),
    collaborationRows().where(sql`${promotions.id} IS NOT NULL`).orderBy(desc(promotions.updatedAt)).limit(100),
    collaborationRows().where(sql`${reviews.id} IS NOT NULL`).orderBy(desc(reviews.createdAt)).limit(100),
    db.select().from(disputes).orderBy(desc(disputes.createdAt)).limit(100),
  ]);
  return {
    offers: allOffers.map(row => offerView(row.offer, row.seller.name, row.product.name)),
    promotions: await Promise.all(allPromotions.map(async row => ({
      ...await draftView(row.promotion!, row.clipStatus), username: row.profile.username, displayName: row.profile.displayName,
      productId: row.product.id, productTitle: row.product.name, offerId: row.offer.id, collaborationId: row.collaboration.id,
    }))),
    reviews: allReviews.map(row => ({ ...reviewView(row.review!, row.seller.name), hiddenAt: iso(row.review!.hiddenAt), moderationReason: row.review!.moderationReason })),
    disputes: allDisputes.map(disputeView),
  };
}

export async function moderatePromotion(actor: AuthClaims, id: string, action: 'remove' | 'restore', reason: string) {
  const result = await db.transaction(async tx => {
    const [promotion] = await tx.select().from(promotions).where(eq(promotions.id, id)).for('update').limit(1);
    if (!promotion) throw notFound('Promotion not found.');
    const status = action === 'remove' ? 'removed' : 'published';
    if (promotion.status === status) return { promotion, changed: false };
    // Restoring is limited to published promotions previously removed here.
    if (action === 'restore' && (!promotion.clipId || !promotion.publishedAt || promotion.status !== 'removed' || promotion.removedByOwner)) {
      throw conflict('Only a previously published promotion can be restored.');
    }
    const [updated] = await tx.update(promotions).set({
      status, reason, removedAt: action === 'remove' ? new Date() : null, updatedAt: new Date(),
    }).where(eq(promotions.id, id)).returning();
    if (updated.clipId) {
      await tx.update(contentPosts).set({
        status: action === 'remove' ? 'removed' : 'published', reviewNote: reason, reviewedAt: new Date(),
      }).where(eq(contentPosts.id, updated.clipId));
    }
    await audit(tx, actor, `influencer.promotion.${action}`, id, reason);
    return { promotion: updated, changed: true };
  });
  if (result.changed) {
    const [row] = await collaborationRows().where(eq(collaborations.id, result.promotion.collaborationId)).limit(1);
    if (result.promotion.clipId) void publishContentEvent({
      type: action === 'remove' ? 'post.removed' : 'post.published', postId: result.promotion.clipId,
      format: 'clip', publisherProfileType: 'influencer', publisherProfileId: row.profile.id, at: new Date().toISOString(),
    });
    await notify(row.profile.mobileUserId, action === 'remove' ? 'Promotion removed' : 'Promotion restored', reason, row.collaboration.id);
  }
  return draftView(result.promotion);
}

export async function moderateReview(actor: AuthClaims, id: string, action: 'hide' | 'restore', reason: string) {
  return db.transaction(async tx => {
    const [review] = await tx.update(reviews).set({
      hiddenAt: action === 'hide' ? new Date() : null, moderationReason: reason,
    }).where(eq(reviews.id, id)).returning();
    if (!review) throw notFound('Review not found.');
    await audit(tx, actor, `influencer.review.${action}`, id, reason);
    return { id: review.id, hiddenAt: iso(review.hiddenAt), moderationReason: review.moderationReason };
  });
}

export async function resolveDispute(actor: AuthClaims, id: string, outcome: NonNullable<Dispute['outcome']>, resolution: string) {
  const dispute = await db.transaction(async tx => {
    const [updated] = await tx.update(disputes).set({
      outcome, resolution, resolvedAt: new Date(),
    }).where(and(eq(disputes.id, id), isNull(disputes.resolvedAt))).returning();
    if (!updated) throw conflict('This dispute is already resolved or no longer exists.');
    await audit(tx, actor, 'influencer.dispute.resolve', id, resolution);
    return updated;
  });
  const [row] = await collaborationRows().where(eq(collaborations.id, dispute.collaborationId)).limit(1);
  await Promise.all([row.profile.mobileUserId, row.seller.mobileUserId].map(userId => notify(
    userId, 'Collaboration dispute resolved', resolution, dispute.collaborationId, `dispute-resolution:${id}`,
    userId === row.seller.mobileUserId ? row.seller.id : undefined,
  )));
  return disputeView(dispute);
}

/** Safe across API instances: event keys prevent duplicate notifications. */
export async function notifyExpiredInfluencerOffers(now = new Date()) {
  const expired = await db.select({ id: offers.id }).from(offers)
    .where(and(lte(offers.endsAt, now), isNull(offers.expiredNoticeAt))).orderBy(asc(offers.endsAt)).limit(100);
  for (const offer of expired) {
    const recipients = await db.select({ id: collaborations.id, userId: profiles.mobileUserId }).from(collaborations)
      .innerJoin(profiles, eq(profiles.id, collaborations.influencerProfileId))
      .where(and(eq(collaborations.offerId, offer.id), inArray(collaborations.status, ['invited', 'applied', 'approved'])));
    await Promise.all(recipients.map(recipient => notificationService.notifyUser(recipient.userId, {
      type: 'system', title: 'Campaign ended', body: 'New orders no longer earn commission for this campaign.',
      idempotencyKey: `campaign-ended:${offer.id}`, data: { feature: 'influencer', collaborationId: recipient.id, role: 'influencer' },
    })));
    await db.update(offers).set({ status: 'ended', expiredNoticeAt: now }).where(and(eq(offers.id, offer.id), isNull(offers.expiredNoticeAt)));
  }
}

export function startInfluencerCampaignJob() {
  const run = () => {
    void notifyExpiredInfluencerOffers().catch(error => console.error('[influencer-campaign-job]', error));
    void expireInfluencerApplicationEvidence().catch(() => console.error('[influencer-application] Could not delete expired evidence.'));
  };
  run();
  const interval = setInterval(run, 15 * 60 * 1_000);
  interval.unref();
}
