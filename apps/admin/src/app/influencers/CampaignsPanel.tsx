'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { apiFetch } from '@/lib/api';

type Campaigns = {
  offers: Array<{
    id: string;
    sellerName: string;
    productTitle: string;
    commissionBps: number;
    startsAt: string;
    endsAt: string;
    requirements: string;
    status: string;
    reason?: string;
    moderationPaused: boolean;
  }>;
  promotions: Array<{
    id: string;
    caption: string;
    displayName: string;
    username: string;
    status: string;
    reason?: string;
    productTitle: string;
    shareUrl?: string;
    collaborationId: string;
    clipId?: string;
    clipStatus?: string;
    videoUrl?: string;
    removedByOwner?: boolean;
  }>;
  reviews: Array<{
    id: string;
    collaborationId: string;
    rating: number;
    communication: number;
    contentQuality: number;
    reliability: number;
    body: string;
    sellerName: string;
    hiddenAt?: string;
    moderationReason?: string;
  }>;
  disputes: Array<{
    id: string;
    collaborationId: string;
    reason: string;
    outcome?: string;
    resolution?: string;
    resolvedAt?: string;
  }>;
};

type ModerationAction = {
  path: string;
  action:
    | 'pause'
    | 'resume'
    | 'remove'
    | 'hide'
    | 'restore'
    | 'resolve'
    | 'approve'
    | 'reject';
  label: string;
};

const queryKey = ['admin', 'influencers', 'overview'];

export function CampaignsPanel({
  canPause,
  canModerate,
}: {
  canPause: boolean;
  canModerate: boolean;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<Campaigns>('/admin/influencers/overview'),
  });
  const [selected, setSelected] = useState<ModerationAction | null>(null);
  const mutation = useMutation({
    mutationFn: ({
      path,
      body,
      clipPath,
    }: {
      path: string;
      body: object;
      clipPath?: string;
    }) =>
      apiFetch(clipPath ?? `/admin/influencers${path}`, {
        method: clipPath ? 'POST' : 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: async () => {
      setSelected(null);
      await queryClient.invalidateQueries({ queryKey });
    },
  });

  function select(action: ModerationAction) {
    mutation.reset();
    setSelected(action);
  }

  function actionRow(path: string, columns: number, clipId?: string) {
    if (selected?.path !== path) return null;
    const isDispute = selected.action === 'resolve';
    const isClipReview =
      selected.action === 'approve' || selected.action === 'reject';
    return (
      <tr>
        <td colSpan={columns}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const inputs = new FormData(event.currentTarget);
              const reason = String(inputs.get('reason')).trim();
              if (!reason) return;
              const body = isDispute
                ? { outcome: inputs.get('outcome'), resolution: reason }
                : isClipReview
                ? { decision: selected.action, note: reason }
                : { action: selected.action, reason };
              mutation.mutate({
                path,
                body,
                clipPath:
                  isClipReview && clipId
                    ? `/admin/moderation/content/${clipId}/review`
                    : undefined,
              });
            }}
          >
            <h3>{selected.label}</h3>
            {isDispute && (
              <label className="field">
                Outcome
                <select name="outcome" required defaultValue="resolved">
                  <option value="resolved">Resolved</option>
                  <option value="seller_caused">Seller caused</option>
                  <option value="influencer_at_fault">
                    Influencer at fault
                  </option>
                </select>
              </label>
            )}
            <label className="field">
              {isDispute ? 'Resolution' : 'Reason'}
              <textarea name="reason" required maxLength={1000} />
            </label>
            <button className="btn" disabled={mutation.isPending} type="submit">
              {selected.label}
            </button>{' '}
            <button
              className="btn secondary"
              disabled={mutation.isPending}
              type="button"
              onClick={() => setSelected(null)}
            >
              Cancel
            </button>
            {mutation.error && (
              <p role="alert" className="error">
                {mutation.error.message}
              </p>
            )}
          </form>
        </td>
      </tr>
    );
  }

  if (query.isPending) return <p className="muted">Loading campaigns…</p>;
  if (query.error)
    return (
      <p className="error" role="alert">
        {query.error.message}
      </p>
    );
  const { offers, promotions, reviews, disputes } = query.data;

  return (
    <>
      <section
        className="card"
        aria-labelledby="offers-title"
        style={{ overflowX: 'auto' }}
      >
        <h2 id="offers-title">Offers</h2>
        {offers.length === 0 ? (
          <p className="muted">No offers.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Product and seller</th>
                <th>Commission</th>
                <th>Campaign dates</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {offers.map((offer) => {
                const path = `/offers/${offer.id}/state`;
                const canChangeState = canPause && offer.status !== 'ended';
                const stateAction = offer.moderationPaused ? 'resume' : 'pause';
                const stateLabel = offer.moderationPaused
                  ? 'Lift moderation pause'
                  : 'Pause offer';
                return (
                  <Fragment key={offer.id}>
                    <tr>
                      <td>
                        <strong>{offer.productTitle}</strong>
                        <div>{offer.sellerName}</div>
                        <div className="muted">{offer.requirements}</div>
                      </td>
                      <td>{offer.commissionBps / 100}%</td>
                      <td>
                        {new Date(offer.startsAt).toLocaleDateString()} –{' '}
                        {new Date(offer.endsAt).toLocaleDateString()}
                      </td>
                      <td>
                        {offer.moderationPaused
                          ? 'Paused by moderation'
                          : offer.status}
                        {offer.reason && (
                          <div className="muted">{offer.reason}</div>
                        )}
                      </td>
                      <td>
                        {canChangeState && (
                          <button
                            type="button"
                            className="btn secondary"
                            onClick={() =>
                              select({
                                path,
                                action: stateAction,
                                label: stateLabel,
                              })
                            }
                          >
                            {stateLabel}
                          </button>
                        )}
                      </td>
                    </tr>
                    {actionRow(path, 5)}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <section
        className="card"
        aria-labelledby="promotions-title"
        style={{ overflowX: 'auto' }}
      >
        <h2 id="promotions-title">Promotional videos</h2>
        {promotions.length === 0 ? (
          <p className="muted">No promotional videos.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Product and influencer</th>
                <th>Promotion</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {promotions.map((promotion) => {
                const path = `/promotions/${promotion.id}/moderation`;
                const isRemoved = promotion.status === 'removed';
                const action = isRemoved ? 'restore' : 'remove';
                const label = isRemoved ? 'Restore video' : 'Remove video';
                const needsReview =
                  promotion.clipStatus === 'pending_review' && promotion.clipId;
                const canChangeVisibility = isRemoved
                  ? Boolean(promotion.clipId && !promotion.removedByOwner)
                  : promotion.clipStatus === 'published';
                return (
                  <Fragment key={promotion.id}>
                    <tr>
                      <td>
                        <strong>{promotion.productTitle}</strong>
                        <div>
                          {promotion.displayName} (@{promotion.username})
                        </div>
                      </td>
                      <td>
                        {promotion.caption}
                        <div className="muted">{promotion.id}</div>
                        {promotion.shareUrl ? (
                          <a
                            href={promotion.shareUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            View promotion
                          </a>
                        ) : canModerate && promotion.videoUrl ? (
                          <a
                            href={promotion.videoUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Preview video
                          </a>
                        ) : null}
                      </td>
                      <td>
                        {(promotion.clipStatus ?? promotion.status).replaceAll(
                          '_',
                          ' '
                        )}
                        {promotion.reason && (
                          <div className="muted">{promotion.reason}</div>
                        )}
                      </td>
                      <td>
                        {canModerate && canChangeVisibility && (
                          <button
                            type="button"
                            className="btn secondary"
                            onClick={() => select({ path, action, label })}
                          >
                            {label}
                          </button>
                        )}
                        {canModerate && needsReview && (
                          <>
                            <button
                              type="button"
                              className="btn secondary"
                              onClick={() =>
                                select({
                                  path,
                                  action: 'approve',
                                  label: 'Approve video',
                                })
                              }
                            >
                              Approve
                            </button>{' '}
                            <button
                              type="button"
                              className="btn secondary"
                              onClick={() =>
                                select({
                                  path,
                                  action: 'reject',
                                  label: 'Reject video',
                                })
                              }
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                    {actionRow(path, 4, promotion.clipId)}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <section
        className="card"
        aria-labelledby="reviews-title"
        style={{ overflowX: 'auto' }}
      >
        <h2 id="reviews-title">Seller reviews</h2>
        {reviews.length === 0 ? (
          <p className="muted">No seller reviews.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Seller and collaboration</th>
                <th>Review</th>
                <th>Visibility</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {reviews.map((review) => {
                const path = `/reviews/${review.id}/moderation`;
                const action = review.hiddenAt ? 'restore' : 'hide';
                const label = review.hiddenAt
                  ? 'Restore review'
                  : 'Hide review';
                return (
                  <Fragment key={review.id}>
                    <tr>
                      <td>
                        <strong>{review.sellerName}</strong>
                        <div className="muted">{review.collaborationId}</div>
                      </td>
                      <td>
                        {review.rating}/5<div>{review.body}</div>
                        <div className="muted">
                          Communication {review.communication}/5 · Content{' '}
                          {review.contentQuality}/5 · Reliability{' '}
                          {review.reliability}/5
                        </div>
                      </td>
                      <td>
                        {review.hiddenAt ? 'Hidden' : 'Public'}
                        {review.moderationReason && (
                          <div className="muted">{review.moderationReason}</div>
                        )}
                      </td>
                      <td>
                        {canModerate && (
                          <button
                            type="button"
                            className="btn secondary"
                            onClick={() => select({ path, action, label })}
                          >
                            {label}
                          </button>
                        )}
                      </td>
                    </tr>
                    {actionRow(path, 4)}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <section
        className="card"
        aria-labelledby="disputes-title"
        style={{ overflowX: 'auto' }}
      >
        <h2 id="disputes-title">Disputes</h2>
        {disputes.length === 0 ? (
          <p className="muted">No disputes.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Collaboration</th>
                <th>Reported issue</th>
                <th>Resolution</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {disputes.map((dispute) => {
                const path = `/disputes/${dispute.id}`;
                return (
                  <Fragment key={dispute.id}>
                    <tr>
                      <td>{dispute.collaborationId}</td>
                      <td>{dispute.reason}</td>
                      <td>
                        {dispute.outcome?.replaceAll('_', ' ') ?? 'Open'}
                        {dispute.resolution && (
                          <div className="muted">{dispute.resolution}</div>
                        )}
                      </td>
                      <td>
                        {canModerate && !dispute.resolvedAt && (
                          <button
                            type="button"
                            className="btn secondary"
                            onClick={() =>
                              select({
                                path,
                                action: 'resolve',
                                label: 'Resolve dispute',
                              })
                            }
                          >
                            Resolve
                          </button>
                        )}
                      </td>
                    </tr>
                    {actionRow(path, 4)}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
