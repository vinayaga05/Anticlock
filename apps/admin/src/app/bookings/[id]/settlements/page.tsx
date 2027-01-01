'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookingSettlementRequestSchema,
  type BookingSettlementRequest,
} from '@anticlock/contracts';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AdminShell } from '@/components/AdminShell';
import { PageTitle } from '@/components/PageTitle';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatLocalDate, formatPaise, parseRupees } from '@/lib/adminFormats';
import styles from './settlements.module.css';

type Settlement = BookingSettlementRequest & {
  createdAt: string;
  actorId: string | null;
};

const settlementTypes: Record<BookingSettlementRequest['type'], string> = {
  payment: 'Payment',
  refund: 'Refund',
  chargeback: 'Chargeback',
  failure: 'Failed payment',
};

export default function BookingSettlementPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();

  return (
    <AdminShell
      breadcrumbs={[
        { label: 'Service bookings', href: '/bookings' },
        { label: 'Settlements' },
      ]}
    >
      <div className="page-header">
        <PageTitle icon="credit-card" tone="teal" title="Booking settlements" />
      </div>
      {hasPermission('orders.manage') ? (
        <BookingSettlements id={id} />
      ) : (
        <p className="notice">
          Your role doesn’t have access to booking settlements.
        </p>
      )}
    </AdminShell>
  );
}

function BookingSettlements({ id }: { id: string }) {
  const path = `/admin/bookings/${encodeURIComponent(id)}/settlements`;
  const queryKey = ['admin', 'bookings', id, 'settlements'];
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: () =>
      apiFetch<{ enabled: boolean; settlements: Settlement[] }>(path),
  });
  const [feedback, setFeedback] = useState('');
  const [recorded, setRecorded] = useState('');
  const [eventType, setEventType] = useState('payment');
  const mutation = useMutation({
    mutationFn: (input: BookingSettlementRequest) =>
      apiFetch<{ replayed: boolean }>(path, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: async ({ replayed }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin', 'bookings'] }),
        client.invalidateQueries({ queryKey: ['admin', 'referrals'] }),
      ]);
      setRecorded(
        replayed ? 'Settlement already recorded.' : 'Settlement recorded.',
      );
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.data?.enabled) return;
    setFeedback('');
    setRecorded('');
    mutation.reset();
    const form = event.currentTarget;
    const values = new FormData(form);
    const get = (name: string) => String(values.get(name) ?? '').trim();
    const amountPaise = eventType === 'failure' ? 0 : parseRupees(get('amount'));
    const occurredAt = new Date(get('occurredAt'));
    const input = BookingSettlementRequestSchema.safeParse({
      type: eventType,
      amountPaise,
      occurredAt: Number.isFinite(occurredAt.getTime())
        ? occurredAt.toISOString()
        : null,
      reference: get('reference'),
      reason: get('reason'),
    });
    if (!input.success) {
      setFeedback(
        eventType === 'failure'
          ? 'Enter a valid date and time, an external evidence reference, and a reason.'
          : 'Enter a positive amount, a valid date and time, an external evidence reference, and a reason.',
      );
      return;
    }
    if (occurredAt.getTime() > Date.now()) {
      setFeedback('Enter an event time that has already passed.');
      return;
    }
    mutation.mutate(input.data, { onSuccess: () => { form.reset(); setEventType('payment'); } });
  }

  if (query.isPending) return <p role="status">Loading settlement history…</p>;
  if (query.isError)
    return (
      <p className="error" role="alert">
        {query.error.message}
      </p>
    );

  return (
    <div className={styles.sections}>
      <p className={`muted ${styles.bookingId}`}>Booking {id}</p>
      <section className="card" aria-labelledby="settlement-history-title">
        <h2 id="settlement-history-title">Settlement history</h2>
        {query.data.settlements.length === 0 ? (
          <p className="muted">No settlements recorded.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Amount</th>
                  <th>External reference</th>
                  <th>Occurred</th>
                  <th>Recorded</th>
                  <th>Reason</th>
                  <th>Recorded by</th>
                </tr>
              </thead>
              <tbody>
                {query.data.settlements.map((entry) => (
                  <tr key={`${entry.type}:${entry.reference}`}>
                    <td>{settlementTypes[entry.type]}</td>
                    <td>{entry.type === 'failure' ? '—' : formatPaise(entry.amountPaise)}</td>
                    <td>{entry.reference}</td>
                    <td>{formatLocalDate(entry.occurredAt)}</td>
                    <td>{formatLocalDate(entry.createdAt)}</td>
                    <td>{entry.reason}</td>
                    <td>{entry.actorId ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {query.data.enabled ? (
        <section className="card" aria-labelledby="settlement-entry-title">
          <h2 id="settlement-entry-title">Record a verified settlement</h2>
          <p className="muted">
            Use a transaction or case reference from your payment provider or
            bank records. For a refund or chargeback, enter only the amount for
            this event.
          </p>
          <form onSubmit={submit}>
            <fieldset disabled={mutation.isPending} className={styles.fields}>
              <legend className={styles.visuallyHidden}>
                Settlement details
              </legend>
              <div className="field">
                <label htmlFor="settlement-event-type">Event type</label>
                <select
                  id="settlement-event-type"
                  name="type"
                  value={eventType}
                  onChange={event => setEventType(event.target.value)}
                >
                  {Object.entries(settlementTypes).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              {eventType !== 'failure' ? <label className="field">
                Amount (₹)
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  max="21474836.47"
                  step="0.01"
                  required
                />
              </label> : null}
              <label className="field">
                Event time in your local time
                <input
                  name="occurredAt"
                  type="datetime-local"
                  step="1"
                  required
                />
              </label>
              <label className="field">
                External evidence reference
                <input
                  name="reference"
                  minLength={3}
                  maxLength={160}
                  required
                />
              </label>
              <label className={`field ${styles.wide}`}>
                Reason
                <textarea
                  name="reason"
                  rows={3}
                  minLength={3}
                  maxLength={500}
                  required
                />
              </label>
            </fieldset>
            {(feedback || mutation.isError) && (
              <p className="error" role="alert">
                {feedback || mutation.error?.message}
              </p>
            )}
            {recorded && (
              <p className="notice success" role="status">
                {recorded}
              </p>
            )}
            <button type="submit" className="btn" disabled={mutation.isPending}>
              {mutation.isPending ? 'Recording…' : 'Record settlement'}
            </button>
          </form>
        </section>
      ) : (
        <p className="notice">
          Manual settlement entry is disabled in this environment.
        </p>
      )}
    </div>
  );
}
