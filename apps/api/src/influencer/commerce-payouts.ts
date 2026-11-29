import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { commercePolicy, DAY_MS, payoutCycleStart, type PayoutEvent } from './commerce-policy.js';
import { lockInfluencerFinance, publishCommerceNotices } from './commerce-ledger.js';
import type { CommerceTransaction } from './commerce-referrals.js';
import {
  createPayoutProvider,
  payoutExecutionMode,
  PayoutProviderError,
  transferFailureReason,
  type ManagedPayoutMode,
  type PayoutExecutionMode,
} from './payout-provider.js';

type PayoutStatus = 'scheduled' | 'processing' | 'paid' | 'failed';
type SetupStatus = 'pending_verification' | 'ready';
type PayoutAccount = {
  providerAccountReference: string;
  status: SetupStatus;
};
export type Payout = {
  id: string;
  influencerId: string;
  amount: number;
  status: PayoutStatus;
  scheduledAt: string;
  paidAt: string | null;
  providerReference: string | null;
  failureReason: string | null;
  retryOf: string | null;
};

const payoutFields = sql`
  payout.id, payout.influencer_id AS "influencerId", payout.amount::float8 AS amount,
  payout.status, payout.scheduled_at AS "scheduledAt", payout.paid_at AS "paidAt",
  payout.provider_reference AS "providerReference", payout.failure_reason AS "failureReason",
  payout.retry_of AS "retryOf"
`;

export async function ownedInfluencer(userId: string) {
  const [profile] = await db.execute<{ id: string }>(sql`
    SELECT profile.id FROM influencer_profiles profile
    JOIN mobile_users mobile ON mobile.id = profile.mobile_user_id AND mobile.is_active
    WHERE profile.mobile_user_id = ${userId}
  `);
  if (!profile) throw new ApiError(404, 'influencer_not_found', 'Enable your Influencer profile first');
  return profile.id;
}

export async function payoutSetup(influencerId: string) {
  const [account] = await db.execute<PayoutAccount>(sql`
    SELECT provider_account_reference AS "providerAccountReference", status
    FROM influencer_payout_accounts WHERE influencer_id = ${influencerId}
  `);
  return account ?? { status: 'not_started', providerAccountReference: null } as const;
}

export async function changePayoutSetup(
  influencerId: string,
  reference: string,
  review?: { status: SetupStatus; reason: string; actorId: string },
) {
  const result = await db.transaction(async tx => {
    await lockInfluencerFinance(tx, influencerId);
    const [profile] = await tx.execute<{ userId: string }>(sql`
      SELECT mobile_user_id AS "userId" FROM influencer_profiles WHERE id = ${influencerId}
    `);
    if (!profile) throw new ApiError(404, 'influencer_not_found', 'Influencer profile not found');
    const [previous] = await tx.execute<PayoutAccount>(sql`
      SELECT provider_account_reference AS "providerAccountReference", status
      FROM influencer_payout_accounts WHERE influencer_id = ${influencerId}
    `);
    if (review && previous?.providerAccountReference !== reference) {
      throw new ApiError(409, 'payout_account_changed', 'The payout reference no longer matches the submitted account');
    }
    if (!review && previous?.providerAccountReference === reference) {
      return { account: previous, userId: profile.userId, invalidated: [] as Array<{ id: string }> };
    }
    const status = review?.status ?? 'pending_verification';
    const [account] = await tx.execute<PayoutAccount>(sql`
      INSERT INTO influencer_payout_accounts (influencer_id, provider_account_reference, status, verification_reason, verified_by)
      VALUES (${influencerId}, ${reference}, ${status}, ${review?.reason ?? null}, ${review?.actorId ?? null})
      ON CONFLICT (influencer_id) DO UPDATE SET provider_account_reference = excluded.provider_account_reference,
        status = excluded.status, verification_reason = excluded.verification_reason, verified_by = excluded.verified_by,
        updated_at = now()
      RETURNING provider_account_reference AS "providerAccountReference", status
    `);
    if (review) await tx.insert(auditLogs).values({
      actorId: review.actorId,
      action: 'influencer.payout_account.review',
      entityType: 'influencer',
      entityId: influencerId,
      metadata: { status, reason: review.reason },
    });
    const invalidated = status === 'ready' ? [] : await tx.execute<{ id: string }>(sql`
      UPDATE influencer_payouts SET status = 'failed', failure_reason = 'Verify payout setup before retrying.'
      WHERE influencer_id = ${influencerId} AND status = 'scheduled'
      RETURNING id
    `);
    return { account: account!, userId: profile.userId, invalidated };
  });
  publishCommerceNotices(result.invalidated.map(({ id }) => ({
    userId: result.userId, key: `payout-setup-changed:${id}`,
    title: 'Payout needs verified setup', body: 'Verify payout setup before retrying.',
    data: { payoutId: id },
  })));
  return result.account;
}

export function adminPayoutAccounts() {
  return db.execute(sql`
    SELECT profile.id AS "influencerId", profile.username, profile.display_name AS "displayName",
      account.provider_account_reference AS "providerAccountReference",
      account.status, account.updated_at AS "updatedAt"
    FROM influencer_payout_accounts account
    JOIN influencer_profiles profile ON profile.id = account.influencer_id
    ORDER BY (account.status = 'pending_verification') DESC, account.updated_at DESC LIMIT 100
  `);
}

export function listPayouts(influencerId?: string, orderId?: string) {
  return db.execute<Payout>(sql`
    SELECT ${payoutFields}
    FROM influencer_payouts payout
    WHERE (${influencerId ?? null}::uuid IS NULL OR payout.influencer_id = ${influencerId ?? null})
      AND (${orderId ?? null}::uuid IS NULL OR EXISTS (
        SELECT 1 FROM influencer_payout_items item JOIN influencer_commissions commission ON commission.id = item.commission_id
        WHERE item.payout_id = payout.id AND commission.order_id = ${orderId ?? null}
      ))
    ORDER BY payout.scheduled_at DESC, payout.created_at DESC LIMIT 100
  `);
}

export function listFinancePayouts() {
  return db.execute<Payout & {
    providerAccountReference: string;
    executionMode: PayoutExecutionMode;
    dispatchAttempts: number;
    lastDispatchAt: string | null;
    lastDispatchError: string | null;
  }>(sql`
    SELECT ${payoutFields}, payout.provider_account_reference AS "providerAccountReference",
      payout.execution_mode AS "executionMode", payout.dispatch_attempts AS "dispatchAttempts",
      payout.last_dispatch_at AS "lastDispatchAt", payout.last_dispatch_error AS "lastDispatchError"
    FROM influencer_payouts payout
    ORDER BY payout.scheduled_at DESC, payout.created_at DESC LIMIT 100
  `);
}

async function reservePayout(
  tx: CommerceTransaction,
  influencerId: string,
  at: Date,
  minimum: number,
  retryOf: string | null,
  executionMode: PayoutExecutionMode,
) {
  const timestamp = at.toISOString();
  const [payout] = await tx.execute<Payout>(sql`
    WITH payout_account AS (
      SELECT account.provider_account_reference FROM influencer_payout_accounts account
      JOIN influencer_profiles profile ON profile.id = account.influencer_id
      JOIN mobile_users mobile ON mobile.id = profile.mobile_user_id AND mobile.is_active
      WHERE account.influencer_id = ${influencerId} AND account.status = 'ready'
        AND account.updated_at <= ${timestamp}::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM influencer_payouts previous WHERE previous.influencer_id = account.influencer_id
            AND (previous.status IN ('scheduled', 'processing') OR
              (${retryOf}::uuid IS NULL AND previous.scheduled_at = ${timestamp}::timestamptz AND previous.retry_of IS NULL))
        )
    ), balances AS (
      SELECT commission.id,
        (LEAST(commission.amount, funding.amount) - distributed.amount)::int AS amount
      FROM influencer_commissions commission
      JOIN influencer_order_attributions attribution
        ON attribution.order_id = commission.order_id AND attribution.item_index = commission.item_index
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(ledger.amount), 0) AS amount FROM influencer_earning_ledger ledger
        WHERE ledger.commission_id = commission.id AND ledger.kind = 'seller_funding'
          AND ledger.created_at <= ${timestamp}::timestamptz
      ) funding
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(item.amount), 0) AS amount FROM influencer_payout_items item
        JOIN influencer_payouts previous ON previous.id = item.payout_id
        WHERE item.commission_id = commission.id AND previous.status IN ('paid', 'processing', 'scheduled')
      ) distributed
      WHERE attribution.influencer_id = ${influencerId}
        AND commission.available_at <= ${timestamp}::timestamptz
    ), reserved AS (
      INSERT INTO influencer_payouts (influencer_id, provider_account_reference, amount, status, scheduled_at, retry_of, execution_mode)
      SELECT ${influencerId}, payout_account.provider_account_reference, totals.amount, 'scheduled', ${timestamp}, ${retryOf}, ${executionMode}
      FROM payout_account CROSS JOIN (SELECT SUM(amount) AS amount FROM balances) totals
      WHERE totals.amount >= ${minimum}
      RETURNING *
    ), lines AS (
      INSERT INTO influencer_payout_items (payout_id, commission_id, amount)
      SELECT reserved.id, balances.id, balances.amount FROM reserved CROSS JOIN balances WHERE balances.amount <> 0
    )
    SELECT ${payoutFields} FROM reserved payout
  `);
  return payout;
}

export async function processInfluencerPayoutCycle(now = new Date()) {
  const policy = commercePolicy();
  const executionMode = payoutExecutionMode();
  const cycleStart = payoutCycleStart(now, policy.payoutCycleDays);
  const candidates = await db.execute<{ id: string }>(sql`
    SELECT account.influencer_id AS id
    FROM influencer_payout_accounts account
    WHERE account.status = 'ready' AND account.updated_at <= ${cycleStart.toISOString()}::timestamptz
      AND NOT EXISTS (
        SELECT 1 FROM influencer_payouts payout WHERE payout.influencer_id = account.influencer_id
          AND (payout.status IN ('scheduled', 'processing')
            OR (payout.scheduled_at = ${cycleStart.toISOString()}::timestamptz AND payout.retry_of IS NULL))
      )
    ORDER BY account.influencer_id
  `);
  let scheduled = 0;
  for (const { id } of candidates) {
    const payout = await db.transaction(async tx => {
      await lockInfluencerFinance(tx, id);
      return reservePayout(tx, id, cycleStart, policy.payoutMinimum, null, executionMode);
    });
    if (payout) scheduled += 1;
  }
  return scheduled;
}

export function nextPayoutAt(now = new Date()) {
  const { payoutCycleDays } = commercePolicy();
  return new Date(payoutCycleStart(now, payoutCycleDays).getTime() + payoutCycleDays * DAY_MS).toISOString();
}

export async function reconcilePayoutEvent(
  payoutId: string,
  event: PayoutEvent,
  actorId: string | null,
  now = new Date(),
) {
  const result = await db.transaction(async tx => {
    const [identity] = await tx.execute<{ influencerId: string; userId: string | null }>(sql`
      SELECT payout.influencer_id AS "influencerId", profile.mobile_user_id AS "userId"
      FROM influencer_payouts payout
      LEFT JOIN influencer_profiles profile ON profile.id = payout.influencer_id
      WHERE payout.id = ${payoutId}
    `);
    if (!identity) throw new ApiError(404, 'payout_not_found', 'Payout not found');
    await lockInfluencerFinance(tx, identity.influencerId);
    const [payout] = await tx.execute<Payout & { executionMode: PayoutExecutionMode }>(sql`
      SELECT ${payoutFields}, payout.execution_mode AS "executionMode"
      FROM influencer_payouts payout WHERE payout.id = ${payoutId}
    `);
    if (!payout) throw new ApiError(404, 'payout_not_found', 'Payout not found');
    if (payout.executionMode !== 'manual' && actorId && event.type !== 'retry') {
      throw new ApiError(409, 'provider_managed_payout', 'Only the payout provider can confirm this transfer');
    }

    const { eventId, ...details } = event;
    const [observed] = await tx.execute(sql`
      INSERT INTO influencer_payout_events (event_id, payout_id, kind, actor_id, payload)
      VALUES (${eventId}, ${payoutId}, ${event.type}, ${actorId}, ${JSON.stringify(details)}::jsonb)
      ON CONFLICT (event_id) DO NOTHING RETURNING event_id
    `);
    if (!observed) {
      const [previous] = await tx.execute<{ matches: boolean; retryPayoutId: string | null }>(sql`
        SELECT payout_id = ${payoutId} AND payload = ${JSON.stringify(details)}::jsonb AS matches,
          result_payout_id AS "retryPayoutId"
        FROM influencer_payout_events WHERE event_id = ${eventId}
      `);
      if (!previous?.matches) throw new ApiError(409, 'event_conflict', 'This payout event ID was already used');
      return { duplicate: true, retryPayoutId: previous.retryPayoutId, notice: null };
    }

    const invalidTransition = () => new ApiError(409, 'invalid_payout_transition', 'This payout update does not match its current status or reference');
    let retryPayoutId: string | null = null;
    let notice: { title: string; body: string } | null = null;
    switch (event.type) {
      case 'submitted': {
        if (payout.providerReference === event.reference) break;
        const canSubmit = payout.executionMode === 'manual' ? payout.status === 'scheduled'
          : payout.status === 'processing' && payout.providerReference === null;
        if (!canSubmit) throw invalidTransition();
        await tx.execute(sql`
          SELECT pg_advisory_xact_lock(hashtextextended(${`shop-payout-reference:${event.reference}`}, 0))
        `);
        const [used] = await tx.execute(sql`SELECT 1 FROM influencer_payouts WHERE provider_reference = ${event.reference}`);
        if (used) throw new ApiError(409, 'reference_conflict', 'This transfer reference was already used');
        await tx.execute(sql`UPDATE influencer_payouts SET status = 'processing', provider_reference = ${event.reference} WHERE id = ${payoutId}`);
        break;
      }
      case 'paid':
        if (event.amount !== undefined && event.amount !== payout.amount) {
          throw new ApiError(409, 'payout_amount_mismatch', 'Transferred amount does not match the scheduled payout');
        }
        if (payout.providerReference !== event.reference || !['processing', 'paid'].includes(payout.status)) throw invalidTransition();
        if (payout.status === 'paid') break;
        await tx.execute(sql`
          UPDATE influencer_payouts SET status = 'paid', paid_at = ${now.toISOString()}, last_dispatch_error = NULL WHERE id = ${payoutId}
        `);
        await tx.execute(sql`
          INSERT INTO influencer_earning_ledger (commission_id, payout_id, kind, amount, event_key, actor_id)
          SELECT commission_id, payout_id, 'payout', amount, ${`payout:${payoutId}`}, ${actorId}
          FROM influencer_payout_items WHERE payout_id = ${payoutId}
        `);
        notice = { title: 'Payout paid', body: 'Your payout transfer has been confirmed.' };
        break;
      case 'failed':
        if (payout.executionMode !== 'manual' && !payout.providerReference) throw invalidTransition();
        if (payout.status === 'failed' && payout.providerReference === (event.reference ?? null) && payout.failureReason === event.reason) break;
        if (!['scheduled', 'processing'].includes(payout.status) || payout.providerReference !== (event.reference ?? null)) throw invalidTransition();
        await tx.execute(sql`
          UPDATE influencer_payouts SET status = 'failed', failure_reason = ${event.reason}, last_dispatch_error = NULL WHERE id = ${payoutId}
        `);
        notice = { title: 'Payout failed', body: event.reason };
        break;
      case 'retry': {
        if (payout.status !== 'failed') throw invalidTransition();
        const [priorRetry] = await tx.execute<{ id: string }>(sql`SELECT id FROM influencer_payouts WHERE retry_of = ${payoutId}`);
        if (!priorRetry && payout.executionMode !== 'manual' && payout.executionMode !== payoutExecutionMode()) {
          throw new ApiError(409, 'payout_mode_unavailable', 'The original payout provider mode must be enabled to retry');
        }
        const retry = priorRetry ?? await reservePayout(tx, identity.influencerId, now,
          commercePolicy().payoutMinimum, payoutId, payout.executionMode);
        if (!retry) throw new ApiError(409, 'payout_unavailable', 'Verify payout setup and check the available balance before retrying');
        retryPayoutId = retry.id;
        await tx.execute(sql`UPDATE influencer_payout_events SET result_payout_id = ${retryPayoutId} WHERE event_id = ${eventId}`);
        break;
      }
    }
    return {
      duplicate: false,
      retryPayoutId,
      notice: identity.userId && notice ? { ...notice, userId: identity.userId, key: `payout:${eventId}`, data: { payoutId } } : null,
    };
  });
  if (result.notice) publishCommerceNotices([result.notice]);
  return { accepted: true, duplicate: result.duplicate, retryPayoutId: result.retryPayoutId };
}

const DISPATCH_INTERVAL_MS = 30_000;

type DispatchCandidate = { id: string; influencerId: string };
type ClaimedPayout = {
  id: string;
  amount: number;
  providerAccountReference: string;
  providerReference: string | null;
  attempt: number;
};

function claimPayoutDispatch(candidate: DispatchCandidate, mode: ManagedPayoutMode, providerKey: string, now: Date) {
  const timestamp = now.toISOString();
  const lease = new Date(now.getTime() + DISPATCH_INTERVAL_MS).toISOString();
  return db.transaction(async tx => {
    await lockInfluencerFinance(tx, candidate.influencerId);
    // From this point the transfer may have reached the provider even if its
    // response is lost. Refunds keep this balance reserved until confirmation.
    const [payout] = await tx.execute<ClaimedPayout>(sql`
      UPDATE influencer_payouts payout
      SET status = 'processing', dispatch_attempts = dispatch_attempts + 1,
        last_dispatch_at = ${timestamp}, next_dispatch_at = ${lease}, dispatch_provider_key = ${providerKey}
      WHERE id = ${candidate.id} AND execution_mode = ${mode}
        AND status IN ('scheduled', 'processing')
        AND coalesce(next_dispatch_at, scheduled_at) <= ${timestamp}::timestamptz
        AND (dispatch_provider_key IS NULL OR dispatch_provider_key = ${providerKey})
      RETURNING id, amount::float8 AS amount, provider_reference AS "providerReference",
        provider_account_reference AS "providerAccountReference", dispatch_attempts AS attempt
    `);
    if (!payout) {
      await tx.execute(sql`
        UPDATE influencer_payouts
        SET last_dispatch_error = 'Restore the original payout provider URL to confirm this transfer.', next_dispatch_at = ${lease}
        WHERE id = ${candidate.id} AND execution_mode = ${mode} AND status = 'processing'
          AND dispatch_provider_key <> ${providerKey}
          AND coalesce(next_dispatch_at, scheduled_at) <= ${timestamp}::timestamptz
      `);
    }
    return payout;
  });
}

export async function dispatchInfluencerPayouts(now = new Date()) {
  const mode = payoutExecutionMode();
  if (mode === 'manual') return 0;
  const { key, transfer } = createPayoutProvider(mode);
  const startedAt = performance.now();
  const candidates = await db.execute<DispatchCandidate>(sql`
    SELECT id, influencer_id AS "influencerId" FROM influencer_payouts
    WHERE execution_mode = ${mode} AND status IN ('scheduled', 'processing')
      AND coalesce(next_dispatch_at, scheduled_at) <= ${now.toISOString()}::timestamptz
    ORDER BY coalesce(next_dispatch_at, scheduled_at), created_at, id LIMIT 20
  `);
  let processed = 0;
  for (const candidate of candidates) {
    const dispatchTime = new Date(now.getTime() + performance.now() - startedAt);
    const payout = await claimPayoutDispatch(candidate, mode, key, dispatchTime);
    if (!payout) continue;
    let message: string | null = null;
    try {
      const receipt = await transfer(payout);
      const reference = receipt.providerReference;
      const eventKey = `payout-provider:${mode}:${payout.id}`;
      if (!payout.providerReference) {
        await reconcilePayoutEvent(payout.id, { type: 'submitted', eventId: `${eventKey}:submitted`, reference }, null, dispatchTime);
      }
      if (receipt.status === 'paid') {
        await reconcilePayoutEvent(payout.id, { type: 'paid', eventId: `${eventKey}:paid`, reference, amount: receipt.amount }, null, dispatchTime);
      } else if (receipt.status === 'failed') {
        await reconcilePayoutEvent(payout.id, {
          type: 'failed', eventId: `${eventKey}:failed`, reference, reason: transferFailureReason(receipt.failureCode),
        }, null, dispatchTime);
      }
      processed += 1;
    } catch (error) {
      message = error instanceof PayoutProviderError ? error.message : 'Transfer reconciliation is pending.';
    }
    await db.execute(sql`
      UPDATE influencer_payouts SET last_dispatch_error = ${message}
      WHERE id = ${payout.id} AND dispatch_attempts = ${payout.attempt}
        AND (status = 'processing' OR ${message}::text IS NULL)
    `);
  }
  return processed;
}

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;
let nextCycleCheck = 0;
export function startInfluencerPayoutJob() {
  if (timer) return;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      if (now.getTime() >= nextCycleCheck) {
        await processInfluencerPayoutCycle(now);
        nextCycleCheck = now.getTime() + 60 * 60_000;
      }
      await dispatchInfluencerPayouts(now);
    } catch (error) {
      console.error('[influencer-payouts]', error);
    } finally {
      running = false;
    }
  };
  void run();
  timer = setInterval(() => void run(), DISPATCH_INTERVAL_MS);
  timer.unref();
}
