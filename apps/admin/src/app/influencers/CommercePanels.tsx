'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api';
import { SellerSettlementsPanel } from './SellerSettlementsPanel';

type Attribution = {
  itemIndex: number;
  productId: string;
  promotionId: string;
  clipId: string | null;
  referralId: string;
  clickedAt: string;
  influencerId: string;
  sellerId: string;
  source: 'shared_link' | 'shop_button';
  commissionRateBps: number;
  eligibleAmount: number;
  commissionId: string | null;
  commissionStatus: string | null;
  commissionAmount: number | null;
  fundedAmount: number | null;
};

type Order = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: string;
  createdAt: string;
  attributionStatus: 'attributed' | 'no_eligible_referral';
  attributions: Attribution[];
};

type Payout = {
  id: string;
  influencerId: string;
  amount: number;
  status: 'scheduled' | 'processing' | 'paid' | 'failed';
  scheduledAt: string;
  paidAt: string | null;
  providerReference: string | null;
  failureReason: string | null;
  retryOf: string | null;
  providerAccountReference?: string;
  executionMode?: PayoutExecutionMode;
  dispatchAttempts?: number;
  lastDispatchAt?: string | null;
  lastDispatchError?: string | null;
};

type PayoutExecutionMode = 'manual' | 'sandbox' | 'provider';
type PayoutList = { payouts: Payout[]; executionMode: PayoutExecutionMode };

type OrderTrace = Order & {
  events: Array<{
    eventId: string;
    type: string;
    reference: string;
    itemIndex: number | null;
    details: { reason?: string; amount?: number };
    createdAt: string;
  }>;
  ledger: Array<{
    commissionId: string | null;
    payoutId: string | null;
    kind: string;
    amount: number;
    reason: string | null;
    eventKey: string;
    createdAt: string;
  }>;
  payouts: Payout[];
};

type PayoutAccount = {
  influencerId: string;
  username: string;
  displayName: string;
  providerAccountReference: string;
  status: 'pending_verification' | 'ready';
  updatedAt: string;
};

type Referral = {
  referralId: string;
  promotionId: string;
  productId: string;
  source: Attribution['source'];
  clickedAt: string;
  expiresAt: string;
  claimed: boolean;
  checkouts: number;
  paidOrders: number;
};

const prefix = '/admin/influencers/commerce';
const queryRoot = ['admin', 'influencers', 'commerce'];
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
});
const money = (amount: number) => inr.format(amount / 100);
const label = (value: string) => value.replaceAll('_', ' ');
const date = (value: string) => new Date(value).toLocaleString();
const payoutActions = {
  scheduled: [
    { type: 'submitted', label: 'Submitted to provider' },
    { type: 'failed', label: 'Provider confirmed failure' },
  ],
  processing: [
    { type: 'paid', label: 'Confirmed paid by provider' },
    { type: 'failed', label: 'Provider confirmed failure' },
  ],
  failed: [{ type: 'retry', label: 'Request retry' }],
  paid: [],
} as const;

function actionsForPayout(
  status: Payout['status'],
  mode?: PayoutExecutionMode,
) {
  if (!mode) return [];
  return status === 'failed' || mode === 'manual' ? payoutActions[status] : [];
}

const payoutModeCopy: Record<
  PayoutExecutionMode,
  { label: string; details: string }
> = {
  manual: {
    label: 'Manual reconciliation',
    details:
      'Record submission and the verified result from the transfer provider.',
  },
  sandbox: {
    label: 'Payout sandbox',
    details:
      'Scheduled payouts and retries use simulated transfers. This environment moves no money.',
  },
  provider: {
    label: 'Automatic provider',
    details:
      'Knock submits queued payouts and checks the provider for transfer results.',
  },
};

function useReconcile<T = unknown>() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: object;
      method?: string;
    }) =>
      apiFetch<T>(`${prefix}${path}`, { method, body: JSON.stringify(body) }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryRoot }),
  });
}

function EventIdInput() {
  return (
    <label className="field">
      Event ID
      <input name="eventId" required maxLength={150} />
      <small className="muted">
        Use the same ID when retrying the same event.
      </small>
    </label>
  );
}

function ReasonInput() {
  return (
    <label className="field">
      Reason
      <textarea name="reason" required maxLength={1000} />
    </label>
  );
}

function MutationStatus({
  isSuccess,
  error,
}: {
  isSuccess: boolean;
  error: Error | null;
}) {
  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error.message}
        </p>
      )}
      {isSuccess && <p role="status">Update recorded.</p>}
    </>
  );
}

function ReferralActivity({
  openOrders,
}: {
  openOrders: (referralId: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const referrals = useQuery({
    queryKey: [...queryRoot, 'referrals', filter],
    queryFn: () =>
      apiFetch<{ referrals: Referral[] }>(
        `${prefix}/referrals${filter ? `?${filter}` : ''}`,
      ),
  });
  return (
    <section className="card" style={{ overflowX: 'auto' }}>
      <h2>Referral activity</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const query = new URLSearchParams();
          for (const key of ['promotionId', 'referralId']) {
            const value = String(values.get(key)).trim();
            if (value) query.set(key, value);
          }
          setFilter(query.toString());
        }}
      >
        <div className="grid-2">
          <label className="field">
            Promotion ID
            <input name="promotionId" maxLength={36} />
          </label>
          <label className="field">
            Referral ID
            <input name="referralId" maxLength={36} />
          </label>
        </div>
        <button className="btn secondary" type="submit">
          Find referrals
        </button>
      </form>
      {referrals.isPending && <p className="muted">Loading referrals…</p>}
      {referrals.error && (
        <p className="error" role="alert">
          {referrals.error.message}
        </p>
      )}
      {referrals.data?.referrals.length === 0 && (
        <p className="muted">No matching referrals.</p>
      )}
      {Boolean(referrals.data?.referrals.length) && (
        <table className="table">
          <thead>
            <tr>
              <th>Referral</th>
              <th>Source</th>
              <th>Click</th>
              <th>Orders</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {referrals.data?.referrals.map((referral) => (
              <tr key={referral.referralId}>
                <td>
                  {referral.referralId}
                  <div className="muted">Promotion {referral.promotionId}</div>
                  <div className="muted">Product {referral.productId}</div>
                </td>
                <td>{label(referral.source)}</td>
                <td>
                  {date(referral.clickedAt)}
                  <div className="muted">
                    Expires {date(referral.expiresAt)}
                  </div>
                </td>
                <td>
                  {referral.claimed ? 'Claimed' : 'Unclaimed'}
                  <div>
                    {referral.checkouts} leads · {referral.paidOrders} paid
                  </div>
                </td>
                <td>
                  {referral.checkouts > 0 && (
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={() => openOrders(referral.referralId)}
                    >
                      View related orders
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function OrderEventForm({
  order,
  canReconcile,
}: {
  order: OrderTrace;
  canReconcile: boolean;
}) {
  const [kind, setKind] = useState('delivery_confirmed');
  const update = useReconcile();
  const hasItem = ['item_refunded', 'adjust_commission'].includes(kind);
  const hasAmount = hasItem || kind === 'payment_captured';
  const hasReason = [
    'item_refunded',
    'order_reversed',
    'payment_failed',
    'adjust_commission',
  ].includes(kind);
  const targets =
    kind === 'adjust_commission'
      ? order.attributions.filter((item) => item.commissionId)
      : order.attributions;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const inputs = new FormData(event.currentTarget);
    const body = {
      eventId: inputs.get('eventId'),
      ...(hasAmount ? { amount: Number(inputs.get('amount')) } : {}),
      ...(hasReason ? { reason: inputs.get('reason') } : {}),
    };
    if (kind === 'adjust_commission') {
      const target = targets.find(
        (item) => item.itemIndex === Number(inputs.get('itemIndex')),
      );
      if (target?.commissionId)
        update.mutate({
          path: `/commissions/${target.commissionId}/adjust`,
          body,
        });
      return;
    }
    update.mutate({
      path: `/orders/${order.orderId}/events`,
      body: {
        ...body,
        type: kind,
        reference: inputs.get('reference'),
        ...(hasItem ? { itemIndex: Number(inputs.get('itemIndex')) } : {}),
        ...(kind === 'order_reversed'
          ? { kind: inputs.get('reversalKind') }
          : {}),
        ...(kind === 'delivery_confirmed' && inputs.get('deliveredAt')
          ? {
              occurredAt: new Date(
                String(inputs.get('deliveredAt')),
              ).toISOString(),
            }
          : {}),
      },
    });
  }

  return (
    <form onSubmit={submit}>
      <h3>Reconcile verified order events</h3>
      <label className="field">
        Event type
        <select
          value={kind}
          onChange={(event) => {
            update.reset();
            setKind(event.target.value);
          }}
        >
          <option value="delivery_confirmed">Delivery confirmed</option>
          {canReconcile && (
            <>
              <option value="payment_captured">Payment captured</option>
              <option value="payment_failed">Payment failed</option>
              <option value="item_refunded">Item refund</option>
              <option value="order_reversed">Order reversal</option>
              <option value="adjust_commission">Commission adjustment</option>
            </>
          )}
        </select>
      </label>
      <div key={kind}>
        <EventIdInput />
        {kind !== 'adjust_commission' && (
          <label className="field">
            Provider or operations reference
            <input name="reference" required maxLength={150} />
          </label>
        )}
        {kind === 'delivery_confirmed' && (
          <label className="field">
            Actual delivery time (optional)
            <input name="deliveredAt" type="datetime-local" />
          </label>
        )}
        {hasItem && (
          <label className="field">
            Order item
            <select name="itemIndex" required>
              {targets.map((item) => (
                <option key={item.itemIndex} value={item.itemIndex}>
                  Item {item.itemIndex + 1} · {item.productId}
                </option>
              ))}
            </select>
          </label>
        )}
        {hasAmount && (
          <label className="field">
            Amount in paise
            <input
              type="number"
              name="amount"
              step="1"
              min={kind === 'adjust_commission' ? undefined : 1}
              required
            />
          </label>
        )}
        {kind === 'order_reversed' && (
          <label className="field">
            Reversal type
            <select name="reversalKind" required>
              <option value="cancellation">Cancellation</option>
              <option value="refund">Refund</option>
              <option value="chargeback">Chargeback</option>
            </select>
          </label>
        )}
        {hasReason && <ReasonInput />}
      </div>
      <button
        className="btn"
        type="submit"
        disabled={update.isPending || (hasItem && targets.length === 0)}
      >
        Record event
      </button>
      <MutationStatus isSuccess={update.isSuccess} error={update.error} />
    </form>
  );
}

export function OrdersPanel({
  canReconcile,
  initialOrderNumber,
}: {
  canReconcile: boolean;
  initialOrderNumber?: string;
}) {
  const initialFilter = initialOrderNumber
    ? new URLSearchParams({ orderNumber: initialOrderNumber }).toString()
    : '';
  const [filter, setFilter] = useState(initialFilter);
  const referralFilter = new URLSearchParams(filter).get('referralId');
  const [selected, setSelected] = useState<string>();
  const orderHeading = useRef<HTMLHeadingElement>(null);
  const orders = useQuery({
    queryKey: [...queryRoot, 'orders', filter],
    queryFn: () =>
      apiFetch<{ orders: Order[] }>(
        `${prefix}/orders${filter ? `?${filter}` : ''}`,
      ),
  });
  const tracedOrderId =
    selected ??
    (initialFilter && filter === initialFilter
      ? orders.data?.orders[0]?.orderId
      : undefined);
  const trace = useQuery({
    queryKey: [...queryRoot, 'order', tracedOrderId],
    enabled: Boolean(tracedOrderId),
    queryFn: () => apiFetch<OrderTrace>(`${prefix}/orders/${tracedOrderId}`),
  });

  return (
    <>
      <section
        className="card"
        style={{ overflowX: 'auto' }}
        aria-labelledby="order-attribution-title"
      >
        <h2 id="order-attribution-title" ref={orderHeading} tabIndex={-1}>
          Order attribution
        </h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            const query = new URLSearchParams();
            for (const key of ['orderNumber', 'promotionId']) {
              const value = String(values.get(key)).trim();
              if (value) query.set(key, value);
            }
            setSelected(undefined);
            setFilter(query.toString());
          }}
        >
          <div className="grid-2">
            <label className="field">
              Exact order number
              <input
                name="orderNumber"
                defaultValue={initialOrderNumber}
                maxLength={100}
              />
            </label>
            <label className="field">
              Promotion ID
              <input name="promotionId" maxLength={36} />
            </label>
          </div>
          <button className="btn secondary" type="submit">
            Find orders
          </button>
        </form>
        {referralFilter && <p>Referral {referralFilter}</p>}
        {orders.isPending && <p className="muted">Loading orders…</p>}
        {orders.error && (
          <p className="error" role="alert">
            {orders.error.message}
          </p>
        )}
        {orders.data?.orders.length === 0 && (
          <p className="muted">No matching orders.</p>
        )}
        {Boolean(orders.data?.orders.length) && (
          <table className="table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Payment</th>
                <th>Attribution</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.data?.orders.map((order) => (
                <tr key={order.orderId}>
                  <td>
                    {order.orderNumber}
                    <div className="muted">{date(order.createdAt)}</div>
                  </td>
                  <td>{label(order.paymentStatus)}</td>
                  <td>
                    {order.attributions.length
                      ? `${order.attributions.length} attributed item(s)`
                      : 'No eligible referral'}
                  </td>
                  <td>
                    <button
                      className="btn secondary"
                      type="button"
                      aria-pressed={order.orderId === tracedOrderId}
                      onClick={() => setSelected(order.orderId)}
                    >
                      View order trace
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {tracedOrderId && trace.isPending && (
        <p className="muted">Loading order trace…</p>
      )}
      {trace.error && (
        <p className="error" role="alert">
          {trace.error.message}
        </p>
      )}
      {trace.data && (
        <section className="card" style={{ overflowX: 'auto' }}>
          <h2>Order {trace.data.orderNumber}</h2>
          <p>
            {label(trace.data.orderStatus)} · Payment{' '}
            {label(trace.data.paymentStatus)}
          </p>
          {trace.data.attributions.length === 0 && (
            <p>
              No eligible referral was attached when this order was created.
            </p>
          )}
          {trace.data.attributions.map((item) => (
            <div key={item.itemIndex} className="card">
              <h3>
                Item {item.itemIndex + 1} · {label(item.source)}
              </h3>
              <dl>
                <dt>Product</dt>
                <dd>{item.productId}</dd>
                <dt>Promotion</dt>
                <dd>{item.promotionId}</dd>
                {item.clipId && (
                  <>
                    <dt>Clip</dt>
                    <dd>{item.clipId}</dd>
                  </>
                )}
                <dt>Referral</dt>
                <dd>
                  {item.referralId} · {date(item.clickedAt)}
                </dd>
                <dt>Influencer</dt>
                <dd>{item.influencerId}</dd>
                <dt>Seller</dt>
                <dd>{item.sellerId}</dd>
                <dt>Eligible item value and rate</dt>
                <dd>
                  {money(item.eligibleAmount)} at {item.commissionRateBps / 100}
                  %
                </dd>
                <dt>Commission</dt>
                <dd>
                  {item.commissionStatus
                    ? `${money(item.commissionAmount ?? 0)} · ${label(
                        item.commissionStatus,
                      )}`
                    : 'Awaiting confirmed payment'}
                </dd>
                <dt>Seller funding</dt>
                <dd>{money(item.fundedAmount ?? 0)}</dd>
              </dl>
            </div>
          ))}
          <SellerSettlementsPanel
            orderId={trace.data.orderId}
            canRecord={canReconcile}
          />
          <h3>Order events</h3>
          {trace.data.events.length === 0 ? (
            <p className="muted">No verified order events.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Reference</th>
                  <th>Details</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {trace.data.events.map((event) => (
                  <tr key={event.eventId}>
                    <td>{label(event.type)}</td>
                    <td>{event.reference}</td>
                    <td>
                      {event.details?.reason}
                      {event.details?.amount !== undefined && (
                        <div>{money(event.details.amount)}</div>
                      )}
                    </td>
                    <td>{date(event.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>Earnings ledger</h3>
          {trace.data.ledger.length === 0 ? (
            <p className="muted">No earnings entries.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Entry</th>
                  <th>Amount</th>
                  <th>Reason</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {trace.data.ledger.map((entry, index) => (
                  <tr key={`${entry.eventKey}-${index}`}>
                    <td>{label(entry.kind)}</td>
                    <td>{money(entry.amount)}</td>
                    <td>{entry.reason}</td>
                    <td>{date(entry.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>Related payouts</h3>
          {trace.data.payouts.length === 0 ? (
            <p className="muted">No related payouts.</p>
          ) : (
            <PayoutTable payouts={trace.data.payouts} />
          )}
          <OrderEventForm
            key={trace.data.orderId}
            order={trace.data}
            canReconcile={canReconcile}
          />
        </section>
      )}
      <ReferralActivity
        openOrders={(referralId) => {
          setSelected(undefined);
          setFilter(new URLSearchParams({ referralId }).toString());
          orderHeading.current?.focus();
        }}
      />
    </>
  );
}

function PayoutTable({
  payouts,
  select,
  executionMode,
}: {
  payouts: Payout[];
  select?: (payoutId: string) => void;
  executionMode?: PayoutExecutionMode;
}) {
  const retryByPayoutId = new Map(
    payouts.flatMap((payout) =>
      payout.retryOf ? [[payout.retryOf, payout] as const] : [],
    ),
  );
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Payout</th>
          <th>Amount</th>
          <th>Status</th>
          <th>Reference</th>
          {select && <th>Actions</th>}
        </tr>
      </thead>
      <tbody>
        {payouts.map((payout) => {
          const retry = retryByPayoutId.get(payout.id);
          const mode = payout.executionMode ?? executionMode;
          const modeUnavailable =
            mode &&
            executionMode &&
            mode !== 'manual' &&
            mode !== executionMode;
          const canUpdate =
            !modeUnavailable &&
            actionsForPayout(payout.status, mode).length > 0;
          const status =
            payout.status === 'scheduled'
              ? 'Queued'
              : mode &&
                mode !== 'manual' &&
                payout.status === 'processing' &&
                !payout.providerReference
              ? 'Provider confirmation pending'
              : label(payout.status);
          const active =
            payout.status === 'scheduled' || payout.status === 'processing';
          return (
            <tr key={payout.id}>
              <td>
                {payout.id}
                <div className="muted">Influencer {payout.influencerId}</div>
                {payout.retryOf && (
                  <div className="muted">Retry of {payout.retryOf}</div>
                )}
                {retry && (
                  <div className="muted">
                    Retried as {retry.id} · {label(retry.status)}
                  </div>
                )}
              </td>
              <td>{money(payout.amount)}</td>
              <td>
                {status}
                {mode && (
                  <div className="muted">{payoutModeCopy[mode].label}</div>
                )}
                <div className="muted">
                  {payout.paidAt ? 'Paid' : 'Scheduled'}{' '}
                  {date(payout.paidAt ?? payout.scheduledAt)}
                </div>
                {active && payout.lastDispatchAt && (
                  <div
                    className="muted"
                    title={payout.lastDispatchError ?? undefined}
                  >
                    {payout.status === 'scheduled'
                      ? 'Submission'
                      : 'Provider check'}{' '}
                    {payout.lastDispatchError ? 'will retry' : 'attempted'} ·{' '}
                    {date(payout.lastDispatchAt)}
                    {payout.dispatchAttempts
                      ? ` · ${payout.dispatchAttempts} attempts`
                      : ''}
                  </div>
                )}
              </td>
              <td>
                {payout.providerReference}
                {payout.providerAccountReference && (
                  <div>Account {payout.providerAccountReference}</div>
                )}
                {payout.failureReason && <div>{payout.failureReason}</div>}
              </td>
              {select && (
                <td>
                  {modeUnavailable && payout.status === 'failed' && !retry && (
                    <small className="muted">
                      Retry requires the original payout environment.
                    </small>
                  )}
                  {canUpdate && !retry && (
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={() => select(payout.id)}
                    >
                      {payout.status === 'failed'
                        ? 'Request retry'
                        : 'Record update'}
                    </button>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PayoutEventForm({
  payout,
  executionMode,
  onRecorded,
  close,
}: {
  payout: Payout;
  executionMode: PayoutExecutionMode;
  onRecorded: (message: string) => void;
  close: () => void;
}) {
  const actions = actionsForPayout(payout.status, executionMode);
  const [selected, setSelected] = useState('');
  const retryEventId = useRef<string>(undefined);
  const type = selected || actions[0]?.type;
  const update = useReconcile<{ retryPayoutId: string | null }>();
  if (!type) return null;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        if (type === 'retry') retryEventId.current ??= crypto.randomUUID();
        update.mutate(
          {
            path: `/payouts/${payout.id}/events`,
            body: {
              type,
              eventId:
                type === 'retry' ? retryEventId.current : fields.get('eventId'),
              reference: fields.get('reference') || undefined,
              reason: fields.get('reason') || undefined,
              ...(type === 'paid'
                ? { amount: Number(fields.get('amount')) }
                : {}),
            },
          },
          {
            onSuccess: ({ retryPayoutId }) =>
              onRecorded(
                retryPayoutId
                  ? `Retry scheduled as ${retryPayoutId}.`
                  : 'Provider update recorded.',
              ),
          },
        );
      }}
    >
      <h3>
        {type === 'retry' ? 'Retry payout' : 'Reconcile payout'} {payout.id}
      </h3>
      {actions.length > 1 && (
        <label className="field">
          Payout update
          <select
            value={type}
            onChange={(event) => {
              update.reset();
              setSelected(event.target.value);
            }}
          >
            {actions.map((action) => (
              <option key={action.type} value={action.type}>
                {action.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {type !== 'retry' && <EventIdInput />}
      {type !== 'retry' && (
        <label className="field">
          Provider reference
          <input
            name="reference"
            required={type !== 'failed'}
            defaultValue={payout.providerReference ?? ''}
            maxLength={150}
          />
        </label>
      )}
      {type === 'paid' && (
        <label className="field">
          Confirmed amount in paise
          <input
            name="amount"
            type="number"
            step="1"
            min="1"
            defaultValue={payout.amount}
            required
          />
        </label>
      )}
      {(type === 'failed' || type === 'retry') && <ReasonInput />}
      <button className="btn" type="submit" disabled={update.isPending}>
        {type === 'retry' ? 'Schedule retry' : 'Record update'}
      </button>{' '}
      <button
        className="btn secondary"
        type="button"
        disabled={update.isPending}
        onClick={close}
      >
        Cancel
      </button>
      <MutationStatus isSuccess={update.isSuccess} error={update.error} />
    </form>
  );
}

export function PayoutsPanel() {
  const [selectedId, setSelectedId] = useState<string>();
  const [message, setMessage] = useState('');
  const [account, setAccount] = useState<PayoutAccount>();
  const [accountMessage, setAccountMessage] = useState('');
  const payouts = useQuery({
    queryKey: [...queryRoot, 'payouts'],
    queryFn: () => apiFetch<PayoutList>(`${prefix}/payouts`),
    refetchInterval: (query) => {
      const current = query.state.data;
      return current &&
        (current.executionMode !== 'manual' ||
          current.payouts.some(
            (payout) =>
              payout.executionMode !== 'manual' &&
              (payout.status === 'scheduled' || payout.status === 'processing'),
          ))
        ? 15_000
        : false;
    },
  });
  const executionMode = payouts.data?.executionMode;
  const modeCopy = executionMode ? payoutModeCopy[executionMode] : undefined;
  const selected = payouts.data?.payouts.find(
    (payout) => payout.id === selectedId,
  );
  const selectedMode = selected?.executionMode ?? executionMode;
  const accounts = useQuery({
    queryKey: [...queryRoot, 'payout-setup'],
    queryFn: () =>
      apiFetch<{ accounts: PayoutAccount[] }>(`${prefix}/payout-setup`),
  });
  const updateAccount = useReconcile();

  return (
    <>
      <section className="card" style={{ overflowX: 'auto' }}>
        <h2>Payout history</h2>
        {modeCopy && (
          <p>
            <strong>{modeCopy.label}</strong> · {modeCopy.details}
          </p>
        )}
        <button
          className="btn secondary"
          type="button"
          disabled={payouts.isFetching}
          onClick={() => void payouts.refetch()}
        >
          Refresh payouts
        </button>
        {message && <p role="status">{message}</p>}
        {payouts.isPending && <p className="muted">Loading payouts…</p>}
        {payouts.error && (
          <p className="error" role="alert">
            {payouts.error.message}
          </p>
        )}
        {payouts.data?.payouts.length === 0 && (
          <p className="muted">No payouts.</p>
        )}
        {payouts.data && payouts.data.payouts.length > 0 && (
          <PayoutTable
            payouts={payouts.data.payouts}
            executionMode={executionMode}
            select={(id) => {
              setMessage('');
              setSelectedId(id);
            }}
          />
        )}
        {selected && selectedMode && (
          <PayoutEventForm
            key={`${selected.id}:${selected.status}:${selectedMode}`}
            payout={selected}
            executionMode={selectedMode}
            onRecorded={(result) => {
              setMessage(result);
              setSelectedId(undefined);
            }}
            close={() => setSelectedId(undefined)}
          />
        )}
      </section>
      <section className="card" style={{ overflowX: 'auto' }}>
        <h2>Payout setup</h2>
        {accountMessage && <p role="status">{accountMessage}</p>}
        {accounts.isPending && (
          <p className="muted">Loading payout accounts…</p>
        )}
        {accounts.error && (
          <p className="error" role="alert">
            {accounts.error.message}
          </p>
        )}
        {accounts.data?.accounts.length === 0 && (
          <p className="muted">No payout accounts submitted.</p>
        )}
        {Boolean(accounts.data?.accounts.length) && (
          <table className="table">
            <thead>
              <tr>
                <th>Influencer</th>
                <th>Provider account reference</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.data?.accounts.map((row) => (
                <tr key={row.influencerId}>
                  <td>
                    {row.displayName}
                    <div className="muted">@{row.username}</div>
                  </td>
                  <td>{row.providerAccountReference}</td>
                  <td>
                    {row.status === 'ready'
                      ? 'Verified and ready'
                      : 'Pending verification'}
                    <div className="muted">Updated {date(row.updatedAt)}</div>
                  </td>
                  <td>
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={() => {
                        updateAccount.reset();
                        setAccountMessage('');
                        setAccount(row);
                      }}
                    >
                      Review setup
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {account && (
          <form
            key={account.influencerId}
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              updateAccount.mutate(
                {
                  path: `/payout-setup/${account.influencerId}`,
                  method: 'PUT',
                  body: {
                    providerAccountReference: values.get(
                      'providerAccountReference',
                    ),
                    status: values.get('status'),
                    reason: values.get('reason'),
                  },
                },
                {
                  onSuccess: () => {
                    setAccountMessage(
                      `Saved payout verification for @${account.username}.`,
                    );
                    setAccount(undefined);
                  },
                },
              );
            }}
          >
            <h3>Review @{account.username}</h3>
            <label className="field">
              Provider account reference
              <input
                name="providerAccountReference"
                value={account.providerAccountReference}
                readOnly
              />
            </label>
            <label className="field">
              Verification
              <select name="status" defaultValue={account.status} required>
                <option value="pending_verification">
                  Pending verification
                </option>
                <option value="ready">Verified and ready</option>
              </select>
            </label>
            <ReasonInput />
            <button
              className="btn"
              type="submit"
              disabled={updateAccount.isPending}
            >
              Save verification
            </button>{' '}
            <button
              className="btn secondary"
              type="button"
              disabled={updateAccount.isPending}
              onClick={() => setAccount(undefined)}
            >
              Cancel
            </button>
            <MutationStatus
              isSuccess={updateAccount.isSuccess}
              error={updateAccount.error}
            />
          </form>
        )}
      </section>
    </>
  );
}
