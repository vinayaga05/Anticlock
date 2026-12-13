import React, { useState } from 'react';
import { Text, View } from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ShopOffer, ShopOfferClaim } from '@anticlock/contracts';
import {
  BusinessWorkspace, WorkspaceCard, WorkspaceField, WorkspaceMessage,
} from '@/features/business-profile/components/BusinessWorkspace';
import { ensureLocationPermission } from '@/features/provider-onboarding/utils/deviceLocation';
import { apiRequest, getApiToken } from '@/shared/api/client';
import { Button } from '@/shared/components/Button';
import { PressableScale } from '@/shared/components/PressableScale';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';

const endpoint = '/v1/shop/offers';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Try again.';
type Navigation = NativeStackNavigationProp<RootStackParamList>;

export function ShopOfferFeed({ city, area, latitude, longitude, providerId, compact, search }: {
  city?: string; area?: string; latitude?: number; longitude?: number;
  providerId?: string; compact?: boolean; search?: string;
}) {
  const { user } = useAuth();
  const { colors, typography } = useTheme();
  const nav = useNavigation<Navigation>();
  const params = new URLSearchParams();
  if (area) params.set('area', area);
  if (city) params.set('city', city);
  if (latitude != null && longitude != null) {
    params.set('latitude', String(latitude));
    params.set('longitude', String(longitude));
  }
  if (providerId) params.set('providerId', providerId);
  if (search?.trim()) params.set('search', search.trim());
  const key = params.toString();
  const query = useQuery({
    queryKey: ['shop-offers', user?.id, key],
    queryFn: ({ signal }) => apiRequest<{ offers: ShopOffer[] }>(`${endpoint}${key ? `?${key}` : ''}`, { signal }),
  });
  const offers = query.data?.offers.slice(0, compact ? 4 : undefined) ?? [];
  if (compact && !offers.length) return null;
  return <View style={{ gap: 8 }}>
    {query.isLoading && <WorkspaceMessage>Loading local offers…</WorkspaceMessage>}
    {query.error && <>
      <WorkspaceMessage error>{errorMessage(query.error)}</WorkspaceMessage>
      <Button title="Retry offers" variant="secondary" onPress={() => void query.refetch()} />
    </>}
    {query.isSuccess && !offers.length && <WorkspaceMessage>No active offers for this selection.</WorkspaceMessage>}
    {offers.map(offer => <PressableScale key={offer.id} accessibilityRole="button"
      onPress={() => nav.navigate('ShopOfferDetail', { offerId: offer.id })}
      style={{ borderWidth: 1, borderColor: colors.borderSoft, backgroundColor: colors.surface, borderRadius: 14, padding: 14, gap: 4 }}>
      <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '700' }]}>{offer.title}</Text>
      <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>{offer.shopName} · {offer.branch.area ?? offer.branch.city} · {offer.kind === 'online' ? 'Online' : 'In store'}</Text>
    </PressableScale>)}
  </View>;
}

async function currentOfferPosition() {
  if (!await ensureLocationPermission()) throw new Error('Allow precise location to unlock this offer at the shop.');
  return new Promise<{ latitude: number; longitude: number; accuracy: number }>((resolve, reject) => {
    Geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
      () => reject(new Error('Your location is unavailable. Try again near the entrance.')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

export function ShopOfferDetailScreen() {
  const { params: { offerId } } = useRoute<RouteProp<RootStackParamList, 'ShopOfferDetail'>>();
  const { user } = useAuth();
  const signedIn = Boolean(user?.id && user.id !== 'temporary-guest');
  const client = useQueryClient();
  const nav = useNavigation<Navigation>();
  const path = `${endpoint}/${offerId}`;
  const [showReport, setShowReport] = useState(false);
  const [details, setDetails] = useState('');
  const queryKey = ['shop-offers', user?.id, 'detail', offerId];
  const query = useQuery({
    queryKey, queryFn: ({ signal }) => apiRequest<{ offer: ShopOffer }>(path, { signal }),
    refetchInterval: 15_000,
  });
  const claim = useMutation({
    mutationFn: async () => {
      const token = getApiToken();
      const location = await currentOfferPosition();
      if (!token || token !== getApiToken()) throw new Error('Your account changed. Reopen the offer.');
      return apiRequest<ShopOfferClaim>(`${path}/claim`, { method: 'POST', body: JSON.stringify(location) });
    },
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['shop-offers', user?.id] }); },
  });
  const report = useMutation({
    mutationFn: () => apiRequest(`${path}/report`, { method: 'POST', body: JSON.stringify({ details }) }),
    onSuccess: () => { setShowReport(false); setDetails(''); },
  });
  const offer = query.data?.offer;
  const activeCode = claim.data && offer?.viewerClaim !== 'redeemed' && Date.parse(claim.data.expiresAt) > Date.now()
    ? claim.data : null;
  return <BusinessWorkspace title={offer?.title ?? 'Local offer'}>
    {query.isLoading && <WorkspaceMessage>Loading offer…</WorkspaceMessage>}
    {query.error && <>
      <WorkspaceMessage error>{errorMessage(query.error)}</WorkspaceMessage>
      <Button title="Retry" variant="secondary" onPress={() => void query.refetch()} />
    </>}
    {offer && <WorkspaceCard title={offer.shopName}>
      <WorkspaceMessage>{offer.branch.name} · {offer.branch.address}</WorkspaceMessage>
      <WorkspaceMessage>Ends {new Date(offer.endsAt).toLocaleString()}</WorkspaceMessage>
      <WorkspaceMessage>{offer.terms}</WorkspaceMessage>
      <Button title="View shop" variant="secondary" onPress={() => nav.navigate('ShopStorefront', { providerId: offer.providerId })} />
      {offer.kind === 'online' && offer.productId && <Button title="View product"
        onPress={() => nav.navigate('ProductDetail', { productId: offer.productId! })} />}
      {offer.kind === 'in_store' && <>
        <WorkspaceMessage>{offer.remaining ?? 0} remaining</WorkspaceMessage>
        {offer.viewerClaim === 'redeemed' ? <WorkspaceMessage>Offer redeemed</WorkspaceMessage> : activeCode ? <>
          <WorkspaceMessage>Show this single-use code to the merchant at this branch.</WorkspaceMessage>
          <Text selectable accessibilityLabel={`Redemption code ${activeCode.code.split('').join(' ')}`}
            style={{ fontSize: 26, fontWeight: '700', letterSpacing: 2, color: '#2657D8' }}>{activeCode.code}</Text>
          <WorkspaceMessage>Code expires {new Date(activeCode.expiresAt).toLocaleTimeString()}</WorkspaceMessage>
        </> : signedIn ? <Button title={offer.viewerClaim === 'active' ? 'Show my code' : 'Unlock at store'}
          disabled={claim.isPending || (offer.remaining === 0 && offer.viewerClaim !== 'active')} loading={claim.isPending}
          onPress={() => claim.mutate()} /> : <WorkspaceMessage>Sign in to unlock at the shop.</WorkspaceMessage>}
        {claim.error && <WorkspaceMessage error>{errorMessage(claim.error)}</WorkspaceMessage>}
      </>}
      {signedIn && !showReport && !report.isSuccess && <Button title="Report offer" variant="ghost" onPress={() => setShowReport(true)} />}
      {showReport && <>
        <WorkspaceField label="Why are you reporting this offer?" maxLength={1000} value={details} multiline onChangeText={setDetails} />
        <Button title="Send report" variant="secondary" disabled={details.trim().length < 3 || report.isPending}
          onPress={() => report.mutate()} />
      </>}
      {report.isSuccess && <WorkspaceMessage>Report sent for review.</WorkspaceMessage>}
      {report.error && <WorkspaceMessage error>{errorMessage(report.error)}</WorkspaceMessage>}
    </WorkspaceCard>}
  </BusinessWorkspace>;
}
