import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { bookings } from '../db/schema.js';

export const ACTIVE_STATUSES = ['pending', 'confirmed', 'reschedule_requested'];
export const bookingOccupiesSlot = or(
  inArray(bookings.status, ACTIVE_STATUSES),
  and(eq(bookings.status, 'awaiting_payment'), gt(bookings.paymentHoldUntil, sql`now()`)),
)!;
