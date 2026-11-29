import { createHash } from 'node:crypto';
import { z } from 'zod';

export type PayoutExecutionMode = 'manual' | 'sandbox' | 'provider';
export type ManagedPayoutMode = Exclude<PayoutExecutionMode, 'manual'>;

export function payoutExecutionMode(): PayoutExecutionMode {
  const mode = process.env.SHOP_PAYOUT_MODE?.trim() || 'manual';
  if (mode === 'manual' || mode === 'sandbox' || mode === 'provider') return mode;
  throw new Error('SHOP_PAYOUT_MODE must be manual, sandbox, or provider');
}

function providerConfig(mode: ManagedPayoutMode) {
  const token = process.env.SHOP_PAYOUT_PROVIDER_TOKEN?.trim();
  if (!token || token.length < 32) {
    throw new Error('SHOP_PAYOUT_PROVIDER_TOKEN must be at least 32 characters');
  }

  let base: URL;
  try {
    base = new URL(process.env.SHOP_PAYOUT_PROVIDER_URL ?? '');
  } catch {
    throw new Error('SHOP_PAYOUT_PROVIDER_URL must be an absolute URL');
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new Error('SHOP_PAYOUT_PROVIDER_URL must not contain credentials, a query, or a fragment');
  }
  if (mode === 'sandbox') {
    const loopback = ['127.0.0.1', '[::1]'].includes(base.hostname);
    if (process.env.NODE_ENV === 'production' || !loopback || base.protocol !== 'http:') {
      throw new Error('Sandbox payouts require a non-production API and a loopback HTTP provider');
    }
  } else if (base.protocol !== 'https:') {
    throw new Error('Provider payouts require an HTTPS provider');
  }
  const normalized = base.href.endsWith('/') ? base.href : `${base.href}/`;
  return { base: normalized, token };
}

export function assertPayoutProviderConfiguration() {
  const mode = payoutExecutionMode();
  if (mode !== 'manual') providerConfig(mode);
}

const transferReceipt = z.object({
  payoutId: z.string().uuid(),
  providerReference: z.string().regex(/^[A-Za-z0-9_.:-]{1,200}$/),
  status: z.enum(['processing', 'paid', 'failed']),
  amount: z.number().int().safe().positive(),
  currency: z.literal('INR'),
  failureCode: z.string().max(100).optional(),
});

type Transfer = {
  id: string;
  providerAccountReference: string;
  providerReference: string | null;
  amount: number;
};

export class PayoutProviderError extends Error {}

export function createPayoutProvider(mode: ManagedPayoutMode) {
  const { base, token } = providerConfig(mode);
  const key = createHash('sha256').update(base).digest('hex');
  const transfer = async (payout: Transfer) => {
    const polling = payout.providerReference !== null;
    const path = polling ? `transfers/${encodeURIComponent(payout.id)}` : 'transfers';
    let response: Response;
    try {
      response = await fetch(new URL(path, base), {
        method: polling ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(polling ? {} : {
            'content-type': 'application/json',
            'idempotency-key': payout.id,
          }),
        },
        body: polling ? undefined : JSON.stringify({
          payoutId: payout.id,
          providerAccountReference: payout.providerAccountReference,
          amount: payout.amount,
          currency: 'INR',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new PayoutProviderError('The provider could not be reached. Confirmation is pending.');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new PayoutProviderError('The provider has not confirmed the transfer.');
    }

    const body = await response.json().catch(() => null);
    const receipt = transferReceipt.safeParse(body);
    if (!receipt.success || receipt.data.payoutId !== payout.id || receipt.data.amount !== payout.amount ||
        (payout.providerReference && receipt.data.providerReference !== payout.providerReference)) {
      throw new PayoutProviderError('The provider returned a receipt that does not match this payout.');
    }
    return receipt.data;
  };
  return { key, transfer };
}

export function transferFailureReason(code: z.infer<typeof transferReceipt>['failureCode']) {
  switch (code) {
    case 'account_rejected': return 'The provider rejected the payout account. Check payout setup before retrying.';
    case 'insufficient_funds': return 'The provider reported insufficient funding. Finance can retry after resolving it.';
    case 'transfer_declined': return 'The provider declined the transfer. Finance can retry after resolving it.';
    default: return 'The provider confirmed the payout failed. Finance can review it before retrying.';
  }
}
