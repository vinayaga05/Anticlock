import { useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type {
  Booking,
  BookingCreditPreview,
  BookingCreditPreviewRequest,
  BookingListFilter,
  BookingListResponse,
  CreateBookingRequest,
  CustomerUpdateBookingRequest,
  CancelBookingRequest,
  CustomerRescheduleBookingRequest,
} from '@anticlock/contracts';
import { ApiError, apiRequest } from './client';
import { isApiEnabled } from './config';
import { readStoredSession } from '@/shared/services/auth/authService';

function ensureAuthToken() {
  const session = readStoredSession();
  if (!session?.token) {
    throw new Error('Not authenticated');
  }
}

export function useBookingsQuery(filter: BookingListFilter = 'all') {
  const session = readStoredSession();
  const canFetch = isApiEnabled && Boolean(session?.token);

  return useInfiniteQuery({
    queryKey: ['bookings', 'list', filter],
    enabled: canFetch,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      ensureAuthToken();
      const params = new URLSearchParams({ filter, limit: '20' });
      if (pageParam) params.set('cursor', pageParam);
      return apiRequest<BookingListResponse>(
        `/v1/bookings?${params.toString()}`,
      );
    },
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });
}

export function useBookingQuery(bookingId: string) {
  const canFetch = isApiEnabled && Boolean(readStoredSession()?.token);
  return useQuery({
    queryKey: ['bookings', 'detail', bookingId],
    enabled: canFetch && Boolean(bookingId),
    queryFn: async () => {
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>(`/v1/bookings/${bookingId}`);
      return res.booking;
    },
    staleTime: 30_000,
  });
}

export function useCreateBookingMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (request: CreateBookingRequest) => {
      if (!isApiEnabled) {
        throw new Error('API not enabled');
      }
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>('/v1/bookings', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return res.booking;
    },
    onSuccess: booking => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      if (booking.credits) qc.invalidateQueries({ queryKey: ['referrals', 'rewards'] });
    },
  });
}

export function useBookingCredits(userId: string | undefined, request: BookingCreditPreviewRequest | null) {
  const key = request ? JSON.stringify([userId, request]) : null;
  const [selection, setSelection] = useState<string | null>(null);
  const quote = useQuery({
    queryKey: ['bookings', 'credit-preview', key],
    enabled: Boolean(isApiEnabled && userId && request && readStoredSession()?.token),
    queryFn: ({ signal }) => {
      if (!request) throw new Error('Choose a service first.');
      ensureAuthToken();
      const query = new URLSearchParams(request);
      return apiRequest<BookingCreditPreview>(`/v1/bookings/credit-preview?${query}`, { signal });
    },
    staleTime: 15_000,
    retry: false,
  });
  const checked = !!key && selection === key && !!quote.data?.eligible;
  const data = quote.data;
  const creditQuote = checked && data && data.payablePaise !== null
    ? { discountPaise: data.discountPaise, payablePaise: data.payablePaise }
    : undefined;
  return {
    data,
    checked,
    creditQuote,
    isFetching: quote.isFetching,
    setChecked: (value: boolean) => setSelection(value ? key : null),
    refresh: () => { setSelection(null); void quote.refetch(); },
  };
}

export function isBookingCreditError(error: unknown): error is ApiError {
  return error instanceof ApiError &&
    ['credit_quote_changed', 'credits_unavailable', 'checkout_credits_expired'].includes(error.code);
}

export function useUpdateBookingMutation(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (request: CustomerUpdateBookingRequest) => {
      if (!isApiEnabled) {
        throw new Error('API not enabled');
      }
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>(`/v1/bookings/${bookingId}`, {
        method: 'PATCH',
        body: JSON.stringify(request),
      });
      return res.booking;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['bookings', bookingId] });
    },
  });
}

export function useCancelBookingMutation(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (request: CancelBookingRequest) => {
      if (!isApiEnabled) {
        throw new Error('API not enabled');
      }
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>(
        `/v1/bookings/${bookingId}/cancel`,
        {
          method: 'POST',
          body: JSON.stringify(request),
        },
      );
      return res.booking;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['bookings', bookingId] });
    },
  });
}

export function useCancelAnyBookingMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      bookingId,
      ...request
    }: CancelBookingRequest & { bookingId: string }) => {
      if (!isApiEnabled) throw new Error('API not enabled');
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>(
        `/v1/bookings/${bookingId}/cancel`,
        { method: 'POST', body: JSON.stringify(request) },
      );
      return res.booking;
    },
    onSuccess: booking => {
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['bookings', booking.id] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useCustomerRescheduleBookingMutation(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (request: CustomerRescheduleBookingRequest) => {
      if (!isApiEnabled) throw new Error('API not enabled');
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>(
        `/v1/bookings/${bookingId}/reschedule`,
        { method: 'POST', body: JSON.stringify(request) },
      );
      return res.booking;
    },
    onSuccess: booking => {
      qc.setQueryData(['bookings', 'detail', booking.id], booking);
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useConfirmCustomerRescheduleMutation(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!isApiEnabled) throw new Error('API not enabled');
      await ensureAuthToken();
      const res = await apiRequest<{ booking: Booking }>(
        `/v1/bookings/${bookingId}/confirm-reschedule`,
        { method: 'POST' },
      );
      return res.booking;
    },
    onSuccess: booking => {
      qc.setQueryData(['bookings', 'detail', booking.id], booking);
      qc.invalidateQueries({ queryKey: ['bookings'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}
