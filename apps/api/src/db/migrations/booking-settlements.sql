ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS credit_discount_paise integer,
  ADD COLUMN IF NOT EXISTS credit_payable_paise integer,
  ADD COLUMN IF NOT EXISTS credit_status text,
  ADD COLUMN IF NOT EXISTS credit_reservation_expires_at timestamptz;

CREATE TABLE IF NOT EXISTS booking_settlements (
  reference text NOT NULL,
  type text NOT NULL,
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  amount_paise integer NOT NULL,
  occurred_at timestamptz NOT NULL,
  reason text NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (type, reference),
  CHECK ((type = 'failure' AND amount_paise = 0)
    OR (type IN ('payment', 'refund', 'chargeback') AND amount_paise > 0))
);

CREATE UNIQUE INDEX IF NOT EXISTS booking_settlement_payment_unique
  ON booking_settlements (booking_id) WHERE type = 'payment';
CREATE INDEX IF NOT EXISTS booking_settlement_booking_idx
  ON booking_settlements (booking_id, occurred_at);
