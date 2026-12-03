import { Hono } from 'hono';
import {
  BookingAdminQuerySchema,
  BookingCreditPreviewRequestSchema,
  BookingListQuerySchema,
  BookingSettlementRequestSchema,
  CancelBookingRequestSchema,
  CreateBookingRequestSchema,
  CustomerRescheduleBookingRequestSchema,
  CustomerUpdateBookingRequestSchema,
  UpdateBookingRequestSchema,
} from '@anticlock/contracts';
import { bookingService } from '../booking/BookingService.js';
import { bookingSettlementHistory, bookingSettlementsEnabled, recordBookingSettlement } from '../booking/BookingSettlementService.js';
import {
  requireAdminSession,
  requireAuth,
  requirePermission,
  type AppEnv,
} from '../middleware/auth.js';
import { httpError } from '../lib/httpError.js';

function requireMobileAuth(c: { get: (k: 'auth') => { kind: string; sub: string } }) {
  const auth = c.get('auth');
  if (auth.kind !== 'mobile') {
    throw Object.assign(new Error('Mobile session required'), {
      code: 'forbidden',
      status: 403,
    });
  }
  return auth;
}

export const bookingMobileRoutes = new Hono<AppEnv>();
bookingMobileRoutes.use('*', requireAuth);

bookingMobileRoutes.post('/', async c => {
  try {
    const auth = requireMobileAuth(c);
    const body = CreateBookingRequestSchema.parse(await c.req.json());
    const booking = await bookingService.createBooking(auth.sub, body);
    return c.json({ booking }, 201);
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

bookingMobileRoutes.get('/', async c => {
  try {
    const auth = requireMobileAuth(c);
    const query = {
      status: c.req.query('status'),
      category: c.req.query('category'),
      filter: c.req.query('filter'),
      limit: c.req.query('limit') ? Number(c.req.query('limit')) : undefined,
      cursor: c.req.query('cursor'),
    };
    const validated = BookingListQuerySchema.parse(query);
    const result = await bookingService.listBookings(auth.sub, validated);
    return c.json(result);
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

bookingMobileRoutes.get('/credit-preview', async c => {
  try {
    const auth = requireMobileAuth(c);
    const input = BookingCreditPreviewRequestSchema.parse({
      providerId: c.req.query('providerId'),
      categoryId: c.req.query('categoryId'),
      serviceMode: c.req.query('serviceMode'),
    });
    c.header('Cache-Control', 'private, no-store');
    return c.json(await bookingService.previewCredits(auth.sub, input));
  } catch (err) {
    const { status, body } = httpError(err, 'booking-credit-preview');
    return c.json(body, status);
  }
});

bookingMobileRoutes.get('/:id', async c => {
  try {
    const auth = requireMobileAuth(c);
    const booking = await bookingService.getBooking(c.req.param('id'), auth.sub);
    if (!booking) {
      return c.json(
        { error: { code: 'not_found', message: 'Booking not found' } },
        404,
      );
    }
    return c.json({ booking });
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

bookingMobileRoutes.patch('/:id', async c => {
  try {
    const auth = requireMobileAuth(c);
    const body = CustomerUpdateBookingRequestSchema.parse(await c.req.json());
    const booking = await bookingService.updateCustomerDetails(
      c.req.param('id'),
      auth.sub,
      body,
    );
    if (!booking) {
      return c.json(
        { error: { code: 'not_found', message: 'Booking not found' } },
        404,
      );
    }
    return c.json({ booking });
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

bookingMobileRoutes.post('/:id/cancel', async c => {
  try {
    const auth = requireMobileAuth(c);
    const body = CancelBookingRequestSchema.parse(await c.req.json());
    const booking = await bookingService.cancelBooking(
      c.req.param('id'),
      auth.sub,
      body.reason,
    );
    if (!booking) {
      return c.json(
        { error: { code: 'not_found', message: 'Booking not found or cannot be cancelled' } },
        404,
      );
    }
    return c.json({ booking });
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

bookingMobileRoutes.post('/:id/reschedule', async c => {
  try {
    const auth = requireMobileAuth(c);
    const body = CustomerRescheduleBookingRequestSchema.parse(await c.req.json());
    const booking = await bookingService.requestCustomerReschedule(
      c.req.param('id'),
      auth.sub,
      body,
    );
    if (!booking) {
      return c.json(
        { error: { code: 'not_found', message: 'Booking not found' } },
        404,
      );
    }
    return c.json({ booking });
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

bookingMobileRoutes.post('/:id/confirm-reschedule', async c => {
  try {
    const auth = requireMobileAuth(c);
    const booking = await bookingService.confirmCustomerReschedule(
      c.req.param('id'),
      auth.sub,
    );
    if (!booking) {
      return c.json(
        { error: { code: 'not_found', message: 'Booking not found' } },
        404,
      );
    }
    return c.json({ booking });
  } catch (err) {
    const { status, body } = httpError(err, 'bookings');
    return c.json(body, status);
  }
});

export const bookingAdminRoutes = new Hono<AppEnv>();
bookingAdminRoutes.use('*', requireAuth);

bookingAdminRoutes.get(
  '/:id/settlements',
  requireAdminSession,
  requirePermission('orders.manage'),
  async c => {
    try {
      const bookingId = c.req.param('id');
      const booking = await bookingService.getBookingAdmin(bookingId);
      if (!booking) return c.json({ error: { code: 'not_found', message: 'Booking not found.' } }, 404);
      const settlements = await bookingSettlementHistory(bookingId);
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        enabled: bookingSettlementsEnabled() || settlements.length > 0 || !!booking.credits,
        settlements,
      });
    } catch (err) {
      const { status, body } = httpError(err, 'booking-settlement-history');
      return c.json(body, status);
    }
  },
);

bookingAdminRoutes.post(
  '/:id/settlements',
  requireAdminSession,
  requirePermission('orders.manage'),
  async c => {
    try {
      const actor = c.get('auth');
      const input = BookingSettlementRequestSchema.parse(await c.req.json().catch(() => null));
      const result = await recordBookingSettlement(c.req.param('id'), input, { id: actor.sub, email: actor.email });
      if (!result.replayed) await bookingService.publishChange(result.booking);
      return c.json({ settlements: result.settlements, replayed: result.replayed }, result.replayed ? 200 : 201);
    } catch (err) {
      const { status, body } = httpError(err, 'booking-settlement');
      return c.json(body, status);
    }
  },
);

bookingAdminRoutes.get(
  '/',
  requirePermission('catalog.read'),
  async c => {
    try {
      const query = {
        userId: c.req.query('userId'),
        providerId: c.req.query('providerId'),
        status: c.req.query('status'),
        from: c.req.query('from'),
        to: c.req.query('to'),
        limit: c.req.query('limit') ? Number(c.req.query('limit')) : undefined,
        cursor: c.req.query('cursor'),
      };
      const validated = BookingAdminQuerySchema.parse(query);
      const result = await bookingService.listBookingsAdmin(validated);
      return c.json(result);
    } catch (err) {
      const { status, body } = httpError(err, 'bookings');
      return c.json(body, status);
    }
  },
);

bookingAdminRoutes.get(
  '/:id',
  requirePermission('catalog.read'),
  async c => {
    try {
      const booking = await bookingService.getBookingAdmin(c.req.param('id'));
      if (!booking) {
        return c.json(
          { error: { code: 'not_found', message: 'Booking not found' } },
          404,
        );
      }
      return c.json({ booking });
    } catch (err) {
      const { status, body } = httpError(err, 'bookings');
      return c.json(body, status);
    }
  },
);

bookingAdminRoutes.patch(
  '/:id',
  requirePermission('catalog.write'),
  async c => {
    try {
      const body = UpdateBookingRequestSchema.parse(await c.req.json());
      const booking = await bookingService.updateBookingAdmin(
        c.req.param('id'),
        body,
      );
      if (!booking) {
        return c.json(
          { error: { code: 'not_found', message: 'Booking not found' } },
          404,
        );
      }
      return c.json({ booking });
    } catch (err) {
      const { status, body } = httpError(err, 'bookings');
      return c.json(body, status);
    }
  },
);
