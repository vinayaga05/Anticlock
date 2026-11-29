'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '@/lib/api';

type SettlementItem = {
  itemIndex: number;
  productId: string;
  commissionId: string | null;
  eligibleAmount: number;
  netItemAmount: number;
  commissionAmount: number;
  fundedAmount: number;
  sellerNetAmount: number;
  postedSellerNetAmount: number;
  sellerNetDelta: number;
  commissionDelta: number;
};

type Settlement = {
  sellerId: string;
  sellerName: string;
  currency: 'INR';
  status: 'awaiting_payment' | 'blocked' | 'ready' | 'settled';
  items: SettlementItem[];
};

type ReceiptItem = {
  itemIndex: number;
  sellerNetAmount: number;
  commissionAmount: number;
};

type Receipt = {
  id: string;
  sellerId: string;
  currency: 'INR';
  reference: string;
  eventId: string;
  actorId: string | null;
  createdAt: string;
  items: ReceiptItem[];
};

type SettlementData = { settlements: Settlement[]; receipts: Receipt[] };
type ReceiptResponse = {
  accepted: true;
  duplicate: boolean;
  receiptId: string;
};

const commerceQueryKey = ['admin', 'influencers', 'commerce'];
const settlementStatus: Record<Settlement['status'], string> = {
  awaiting_payment: 'Awaiting confirmed payment',
  blocked: 'Settlement blocked',
  ready: 'Ready to reconcile',
  settled: 'Reconciled',
};
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
});
const money = (amount: number) => inr.format(amount / 100);
const date = (value: string) => new Date(value).toLocaleString();

function canReconcileItem(item: SettlementItem) {
  return (
    Boolean(item.commissionId) &&
    item.sellerNetAmount >= 0 &&
    (item.sellerNetDelta !== 0 || item.commissionDelta !== 0)
  );
}

function SettlementForm({
  endpoint,
  settlement,
  onClose,
  onRecorded,
}: {
  endpoint: string;
  settlement: Settlement;
  onClose: () => void;
  onRecorded: (receipt: ReceiptResponse) => void;
}) {
  const client = useQueryClient();
  const request = useRef<{ key: string; eventId: string }>(undefined);
  const rows = settlement.items.filter(canReconcileItem);
  const [selectedItems, setSelectedItems] = useState(
    () => new Set(rows.map((item) => item.itemIndex)),
  );
  const update = useMutation({
    mutationFn: (body: object) =>
      apiFetch<ReceiptResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: commerceQueryKey });
      onRecorded(result);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const reference = String(fields.get('reference')).trim();
    const items = rows
      .filter((item) => selectedItems.has(item.itemIndex))
      .map((item) => ({
        itemIndex: item.itemIndex,
        sellerNetAmount: item.sellerNetDelta,
        commissionAmount: item.commissionDelta,
      }));
    const key = JSON.stringify({ reference, items });
    if (request.current?.key !== key)
      request.current = { key, eventId: crypto.randomUUID() };
    update.mutate({
      sellerId: settlement.sellerId,
      currency: settlement.currency,
      eventId: request.current.eventId,
      reference,
      items,
    });
  }

  return (
    <form className="card" onSubmit={submit}>
      <h4>Record {settlement.sellerName} settlement</h4>
      <p>Match these amounts to the confirmed seller statement or transfer.</p>
      <fieldset disabled={update.isPending}>
        <legend>Confirmed items</legend>
        {rows.map((item) => (
          <label
            key={item.itemIndex}
            style={{ display: 'block', marginBottom: 8 }}
          >
            <input
              type="checkbox"
              checked={selectedItems.has(item.itemIndex)}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelectedItems((previous) => {
                  const next = new Set(previous);
                  if (checked) next.add(item.itemIndex);
                  else next.delete(item.itemIndex);
                  return next;
                });
              }}
            />{' '}
            Item {item.itemIndex + 1} · Seller net {money(item.sellerNetDelta)}{' '}
            · Commission {money(item.commissionDelta)}
          </label>
        ))}
        <label className="field">
          Confirmed settlement reference
          <input name="reference" required maxLength={200} pattern=".*\S.*" />
        </label>
      </fieldset>
      <button
        className="btn"
        type="submit"
        disabled={update.isPending || !selectedItems.size}
      >
        Record confirmed settlement
      </button>{' '}
      <button
        className="btn secondary"
        type="button"
        disabled={update.isPending}
        onClick={onClose}
      >
        Cancel
      </button>
      {update.error && (
        <p role="alert" className="error">
          {update.error.message}
        </p>
      )}
    </form>
  );
}

export function SellerSettlementsPanel({
  orderId,
  canRecord,
}: {
  orderId: string;
  canRecord: boolean;
}) {
  const endpoint = `/admin/influencers/commerce/orders/${orderId}/seller-settlements`;
  const [selected, setSelected] = useState<Settlement>();
  const [receipt, setReceipt] = useState<ReceiptResponse>();
  const query = useQuery({
    queryKey: [...commerceQueryKey, 'seller-settlements', orderId],
    queryFn: () => apiFetch<SettlementData>(endpoint),
  });
  const sellerNames = new Map(
    query.data?.settlements.map((seller) => [
      seller.sellerId,
      seller.sellerName,
    ]),
  );

  return (
    <section aria-labelledby="seller-settlements-title">
      <h3 id="seller-settlements-title">Seller settlements</h3>
      {query.isPending && <p className="muted">Loading seller settlements…</p>}
      {query.error && (
        <p role="alert" className="error">
          {query.error.message}
        </p>
      )}
      {query.data?.settlements.length === 0 && (
        <p className="muted">No attributed seller settlements.</p>
      )}
      {receipt && (
        <p role="status">
          {receipt.duplicate
            ? 'Settlement already recorded'
            : 'Settlement recorded'}{' '}
          · Receipt {receipt.receiptId}
        </p>
      )}
      {query.data?.settlements.map((seller) => (
        <div className="card" key={seller.sellerId}>
          <h4>
            {seller.sellerName} · {settlementStatus[seller.status]}
          </h4>
          <table className="table">
            <thead>
              <tr>
                <th>Order item</th>
                <th>Net item value</th>
                <th>Expected commission</th>
                <th>Recorded withholding</th>
                <th>Seller net</th>
                <th>Seller net to reconcile</th>
                <th>Commission to reconcile</th>
              </tr>
            </thead>
            <tbody>
              {seller.items.map((item) => (
                <tr key={item.itemIndex}>
                  <td>
                    Item {item.itemIndex + 1}
                    <div className="muted">{item.productId}</div>
                  </td>
                  <td>{money(item.netItemAmount)}</td>
                  <td>{money(item.commissionAmount)}</td>
                  <td>{money(item.fundedAmount)}</td>
                  <td>
                    {money(item.sellerNetAmount)}
                    <div className="muted">
                      Recorded {money(item.postedSellerNetAmount)}
                    </div>
                  </td>
                  <td>{money(item.sellerNetDelta)}</td>
                  <td>
                    {money(item.commissionDelta)}
                    {item.sellerNetAmount < 0 && (
                      <div className="muted">
                        Commission exceeds the net item value.
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canRecord &&
            seller.status === 'ready' &&
            seller.items.some(canReconcileItem) && (
              <button
                className="btn secondary"
                type="button"
                disabled={Boolean(selected)}
                onClick={() => {
                  setReceipt(undefined);
                  setSelected(seller);
                }}
              >
                Reconcile confirmed settlement
              </button>
            )}
        </div>
      ))}
      {selected && (
        <SettlementForm
          key={selected.sellerId}
          endpoint={endpoint}
          settlement={selected}
          onClose={() => setSelected(undefined)}
          onRecorded={(result) => {
            setSelected(undefined);
            setReceipt(result);
          }}
        />
      )}
      {Boolean(query.data?.receipts.length) && (
        <>
          <h4>Settlement receipts</h4>
          <table className="table">
            <thead>
              <tr>
                <th>Seller</th>
                <th>Reference</th>
                <th>Items</th>
                <th>Seller net</th>
                <th>Commission</th>
                <th>Recorded</th>
              </tr>
            </thead>
            <tbody>
              {query.data?.receipts.map((record) => (
                <tr key={record.id}>
                  <td>{sellerNames.get(record.sellerId) ?? record.sellerId}</td>
                  <td>
                    {record.reference}
                    <div className="muted">{record.id}</div>
                  </td>
                  <td>
                    {record.items.map((item) => item.itemIndex + 1).join(', ')}
                  </td>
                  <td>
                    {money(
                      record.items.reduce(
                        (amount, item) => amount + item.sellerNetAmount,
                        0,
                      ),
                    )}
                  </td>
                  <td>
                    {money(
                      record.items.reduce(
                        (amount, item) => amount + item.commissionAmount,
                        0,
                      ),
                    )}
                  </td>
                  <td>{date(record.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
