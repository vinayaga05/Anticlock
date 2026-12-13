import React, { useState } from 'react';
import { Alert, Linking, Share, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ManagedShopOffer, ShopBranch, ShopMerchantMetrics, ShopOfferKind } from '@anticlock/contracts';
import {
  BusinessWorkspace, WorkspaceCard, WorkspaceField, WorkspaceMessage,
} from '@/features/business-profile/components/BusinessWorkspace';
import { useBusinessProfileQuery } from '@/features/business-profile/businessProfileHooks';
import { MapLocationField, type ConfirmedBusinessLocation } from '@/features/provider-onboarding/components/MapLocationField';
import { apiRequest } from '@/shared/api/client';
import { useShopMerchantCatalogQuery } from '@/shared/api/shopHooks';
import { Button } from '@/shared/components/Button';
import { useAuth } from '@/shared/context/AuthProvider';
import type { RootStackParamList } from '@/shared/navigation/types';
import { shopStorefrontLink } from '@/features/shop/shopDiscovery';
import { ShopMerchantCatalog } from './ShopMerchantCatalog';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type MerchantOffers = { offers: ManagedShopOffer[]; branches: ShopBranch[]; inStoreEnabled: boolean };
const labels = {
  en: {
    title: 'Manage Shop', profile: 'Hours, photos and profile', storefront: 'View storefront', share: 'Share storefront',
    qr: 'Show storefront QR', inbox: 'Enquiry inbox', catalog: 'Catalog', offers: 'Offers and branches', metrics: 'Shop activity',
    views: 'Daily unique storefront views', searchViews: 'Storefront views from search', enquiries: 'Enquiries',
    replies: 'Quotes sent', paidOrders: 'Paid orders', claims: 'Offer claims', redemptions: 'Redemptions',
    replyTime: 'Average time to first reply',
  },
  ta: {
    title: 'கடையை நிர்வகி', profile: 'நேரம், படங்கள் மற்றும் சுயவிவரம்', storefront: 'கடையைப் பார்', share: 'கடையைப் பகிர்',
    qr: 'கடையின் QR குறியீட்டைக் காட்டு', inbox: 'விலை விசாரணைகள்', catalog: 'பொருள் பட்டியல்',
    offers: 'சலுகைகள் மற்றும் கிளைகள்', metrics: 'கடை செயல்பாடு', views: 'கடையைப் பார்த்தவர்கள் (தினசரி)',
    searchViews: 'தேடலிலிருந்து கடைக்கு வந்தவர்கள்', enquiries: 'விசாரணைகள்',
    replies: 'அனுப்பிய விலை விவரங்கள்', paidOrders: 'பணம் செலுத்திய ஆர்டர்கள்', claims: 'பெற்ற சலுகைகள்',
    redemptions: 'பயன்படுத்திய சலுகைகள்',
    replyTime: 'முதல் பதிலுக்கான சராசரி நேரம்',
  },
};
const defaultLabels = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('ta') ? labels.ta : labels.en;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';
const offerStatus = { pending_review: 'Awaiting review', active: 'Approved', rejected: 'Rejected', disabled: 'Disabled' };

function send<T>(path: string, body: unknown, method = 'POST') {
  return apiRequest<T>(path, { method, body: JSON.stringify(body) });
}

export function ShopManageScreen() {
  const nav = useNavigation<Nav>();
  const { params: { providerId } } = useRoute<RouteProp<RootStackParamList, 'ShopManage'>>();
  const { user } = useAuth();
  const profile = useBusinessProfileQuery(providerId);
  const authorized = Boolean(user?.id && profile.data?.viewer.canManage && profile.data.verified);
  const [panel, setPanel] = useState<'catalog' | 'offers' | 'metrics'>();
  const ui = defaultLabels;
  const link = shopStorefrontLink(providerId);
  return <BusinessWorkspace title={ui.title} subtitle={profile.data?.name}>
    {profile.isLoading && <WorkspaceMessage>Loading shop…</WorkspaceMessage>}
    {profile.error && <WorkspaceCard>
      <WorkspaceMessage error>{errorText(profile.error)}</WorkspaceMessage>
      <Button title="Retry" variant="secondary" onPress={() => void profile.refetch()} />
    </WorkspaceCard>}
    {profile.data && !authorized && <WorkspaceMessage>An approved business manager is required.</WorkspaceMessage>}
    {authorized && <>
      <WorkspaceCard>
        <Button title={ui.profile} variant="secondary" onPress={() => nav.navigate('BusinessManage', { providerId })} />
        <Button title={ui.storefront} variant="secondary" onPress={() => nav.navigate('ShopStorefront', { providerId })} />
        <Button title={ui.share} variant="secondary" onPress={() => void Share.share({ message: link }).catch(error => Alert.alert(ui.share, errorText(error)))} />
        <Button title={ui.qr} variant="secondary" onPress={() => void Linking.openURL(`https://site.anticlock.online/shop/qr/${encodeURIComponent(providerId)}`)
          .catch(error => Alert.alert(ui.qr, errorText(error)))} />
        <Button title={ui.inbox} onPress={() => nav.navigate('ShopMerchantQuotes', { providerId })} />
      </WorkspaceCard>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {([['catalog', ui.catalog], ['offers', ui.offers], ['metrics', ui.metrics]] as const).map(([id, label]) =>
          <Button key={id} title={label} variant={panel === id ? 'primary' : 'secondary'}
            onPress={() => setPanel(panel === id ? undefined : id)} />)}
      </View>
      {panel === 'catalog' && <ShopMerchantCatalog providerId={providerId} />}
      {panel === 'offers' && <MerchantOffersPanel providerId={providerId} />}
      {panel === 'metrics' && <ShopMetrics providerId={providerId} />}
    </>}
  </BusinessWorkspace>;
}

function ShopMetrics({ providerId }: { providerId: string }) {
  const { user } = useAuth();
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ['managed-shop-metrics', user?.id, providerId],
    queryFn: ({ signal }) => apiRequest<{ metrics: ShopMerchantMetrics }>(
      `/v1/shop/offers/merchant/${providerId}/metrics`, { signal },
    ),
  });
  const ui = defaultLabels;
  return <WorkspaceCard title={ui.metrics}>
    {isLoading && <WorkspaceMessage>Loading shop activity…</WorkspaceMessage>}
    {error && <>
      <WorkspaceMessage error>{errorText(error)}</WorkspaceMessage>
      <Button title="Retry" variant="secondary" onPress={() => void refetch()} />
    </>}
    {data && ([
      ['storefrontViews', ui.views], ['searchViews', ui.searchViews], ['enquiries', ui.enquiries],
      ['replies', ui.replies], ['paidOrders', ui.paidOrders], ['claims', ui.claims], ['redemptions', ui.redemptions],
    ] as const).map(([key, label]) => <WorkspaceMessage key={key}>{label} · {data.metrics[key]}</WorkspaceMessage>)}
    {data?.metrics.averageReplyMinutes != null && (
      <WorkspaceMessage>{ui.replyTime} · {data.metrics.averageReplyMinutes} min</WorkspaceMessage>
    )}
  </WorkspaceCard>;
}

function MerchantOffersPanel({ providerId }: { providerId: string }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const key = ['managed-shop-offers', user?.id, providerId];
  const path = `/v1/shop/offers/merchant/${providerId}`;
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => apiRequest<MerchantOffers>(path, { signal }) });
  const [branchName, setBranchName] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [location, setLocation] = useState<ConfirmedBusinessLocation | null>(null);
  const [branchId, setBranchId] = useState('');
  const [merchantBranchId, setMerchantBranchId] = useState('');
  const [kind, setKind] = useState<ShopOfferKind>('online');
  const [title, setTitle] = useState('');
  const [terms, setTerms] = useState('');
  const [productId, setProductId] = useState('');
  const [startDays, setStartDays] = useState('0');
  const [durationDays, setDurationDays] = useState('7');
  const [quantity, setQuantity] = useState('');
  const [code, setCode] = useState('');
  const products = useShopMerchantCatalogQuery(providerId, user?.id, kind === 'online');
  const eligibleProducts = products.data?.pages.flatMap(page => page.products).filter(product =>
    product.fulfillmentType === 'physical' && product.reviewStatus === 'approved'
    && product.status === 'published' && product.requestedVisibility === 'public') ?? [];
  const refresh = () => {
    void client.invalidateQueries({ queryKey: key });
    void client.invalidateQueries({ queryKey: ['shop-offers'] });
    void client.invalidateQueries({ queryKey: ['managed-shop-metrics', user?.id, providerId] });
  };
  const addBranch = useMutation({
    mutationFn: () => {
      if (!location) throw new Error('Confirm the entrance on the map.');
      return send<{ branch: ShopBranch }>(`${path}/branches`, {
        name: branchName.trim(), address: location.address, city: city.trim(),
        area: location.area?.trim() || undefined,
        latitude: Number(location.latitude), longitude: Number(location.longitude),
      });
    },
    onSuccess: ({ branch }) => {
      setBranchId(branch.id); setBranchName(''); setCity(''); setAddress(''); setLocation(null);
      refresh();
    },
  });
  const publish = useMutation({
    mutationFn: () => {
      if (!/^\d{1,3}$/.test(startDays) || !/^\d{1,3}$/.test(durationDays) || Number(durationDays) < 1) {
        throw new Error('Enter when the offer starts and how many days it lasts.');
      }
      const day = 86_400_000;
      const start = Date.now() + Number(startDays) * day;
      return send<{ id: string }>(path, {
        branchId, title, terms, kind, startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + Number(durationDays) * day).toISOString(),
        ...(kind === 'online' ? { productId } : { quantity: Number(quantity) }),
      });
    },
    onSuccess: () => { setTitle(''); setTerms(''); setQuantity(''); refresh(); },
  });
  const archive = useMutation({
    mutationFn: (id: string) => send(`${path}/branches/${id}/archive`, {}, 'PUT'),
    onSuccess: (_, id) => {
      if (branchId === id) setBranchId('');
      if (merchantBranchId === id) setMerchantBranchId('');
      refresh();
    },
  });
  const disable = useMutation({
    mutationFn: (offerId: string) => send(`${path}/${offerId}/disable`, {}, 'PUT'),
    onSuccess: refresh,
  });
  const redeem = useMutation({
    mutationFn: () => send<{ title: string }>(`${path}/redeem`, { branchId: merchantBranchId, code }),
    onSuccess: () => { setCode(''); refresh(); },
  });
  const data = query.data;
  return <>
    {query.isLoading && <WorkspaceMessage>Loading branches and offers…</WorkspaceMessage>}
    {query.error && <>
      <WorkspaceMessage error>{errorText(query.error)}</WorkspaceMessage>
      <Button title="Retry" variant="secondary" onPress={() => void query.refetch()} />
    </>}
    {data && <>
      <WorkspaceCard title="Branches">
        {data.branches.map(branch => <View key={branch.id} style={{ gap: 4 }}>
          <WorkspaceMessage>{branch.name} · {branch.address}</WorkspaceMessage>
          <Button title="Archive branch" accessibilityLabel={`Archive ${branch.name}`}
            variant="ghost" disabled={archive.isPending} onPress={() => Alert.alert('Archive branch?', branch.name, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Archive', onPress: () => archive.mutate(branch.id) },
            ])} />
        </View>)}
        {archive.error && <WorkspaceMessage error>{errorText(archive.error)}</WorkspaceMessage>}
        <WorkspaceField label="Branch name" value={branchName} onChangeText={setBranchName} maxLength={80} />
        <WorkspaceField label="Address" value={address} onChangeText={value => { setAddress(value); setLocation(null); }} maxLength={300} />
        <MapLocationField value={location} addressQuery={address} addressParts={{ address, city }}
          onChange={point => {
            setLocation(point);
            if (point) { setAddress(point.address); if (point.city) setCity(point.city); }
          }} />
        <WorkspaceField label="Town or city" value={city} onChangeText={setCity} maxLength={100} />
        {addBranch.error && <WorkspaceMessage error>{errorText(addBranch.error)}</WorkspaceMessage>}
        <Button title="Add branch" disabled={!branchName.trim() || !city.trim() || !location || addBranch.isPending}
          loading={addBranch.isPending} onPress={() => addBranch.mutate()} />
      </WorkspaceCard>
      {data.branches.length > 0 && <WorkspaceCard title="Create offer">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {data.branches.map(branch => <Button key={branch.id} title={branch.name}
            variant={branchId === branch.id ? 'primary' : 'secondary'} onPress={() => setBranchId(branch.id)} />)}
        </View>
        {data.inStoreEnabled && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button title="Online" variant={kind === 'online' ? 'primary' : 'secondary'} onPress={() => setKind('online')} />
          <Button title="In store" variant={kind === 'in_store' ? 'primary' : 'secondary'} onPress={() => setKind('in_store')} />
        </View>}
        <WorkspaceField label="Offer title" value={title} onChangeText={setTitle} maxLength={120} />
        <WorkspaceField label="Terms and eligibility" value={terms} onChangeText={setTerms} multiline maxLength={2000} />
        <WorkspaceField label="Starts in (days)" value={startDays} onChangeText={setStartDays} keyboardType="number-pad" maxLength={3} />
        <WorkspaceField label="Active for (days)" value={durationDays} onChangeText={setDurationDays} keyboardType="number-pad" maxLength={3} />
        {kind === 'online' ? <>
          <WorkspaceMessage>Choose the published product to show with this promotion. Checkout uses its current catalog price.</WorkspaceMessage>
          {products.error && <Button title="Retry loading products" variant="secondary" onPress={() => void products.refetch()} />}
          {eligibleProducts.map(product => <Button key={product.id} title={product.name}
            variant={productId === product.id ? 'primary' : 'secondary'} onPress={() => setProductId(product.id)} />)}
          {products.hasNextPage && <Button title="Load more products" variant="secondary" loading={products.isFetchingNextPage}
            onPress={() => void products.fetchNextPage()} />}
        </> : <WorkspaceField label="Redemption quantity" value={quantity} onChangeText={setQuantity} keyboardType="number-pad" maxLength={5} />}
        {publish.error && <WorkspaceMessage error>{errorText(publish.error)}</WorkspaceMessage>}
        {publish.isSuccess && <WorkspaceMessage>Offer submitted for review.</WorkspaceMessage>}
        <Button title="Submit offer for review" loading={publish.isPending}
          disabled={publish.isPending || !branchId || title.trim().length < 3 || terms.trim().length < 3 ||
            (kind === 'online' ? !productId : !/^\d{1,5}$/.test(quantity) || Number(quantity) < 1)}
          onPress={() => publish.mutate()} />
      </WorkspaceCard>}
      {data.inStoreEnabled && data.branches.length > 0 && <WorkspaceCard title="Redeem at the counter">
        <WorkspaceMessage>Choose your branch and enter the customer's code.</WorkspaceMessage>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {data.branches.map(branch => <Button key={branch.id} title={branch.name}
            variant={merchantBranchId === branch.id ? 'primary' : 'secondary'} onPress={() => setMerchantBranchId(branch.id)} />)}
        </View>
        <WorkspaceField label="Redemption code" value={code} onChangeText={value => setCode(value.toUpperCase())} maxLength={12} />
        {redeem.error && <WorkspaceMessage error>{errorText(redeem.error)}</WorkspaceMessage>}
        {redeem.data && <WorkspaceMessage>{redeem.data.title} redeemed.</WorkspaceMessage>}
        <Button title="Verify and redeem" disabled={!merchantBranchId || !/^[A-F0-9]{12}$/.test(code) || redeem.isPending}
          loading={redeem.isPending} onPress={() => redeem.mutate()} />
      </WorkspaceCard>}
      {disable.error && <WorkspaceMessage error>{errorText(disable.error)}</WorkspaceMessage>}
      {data.offers.map(offer => <WorkspaceCard key={offer.id} title={offer.title}>
        <WorkspaceMessage>{offer.branch.name} · {offerStatus[offer.status]}</WorkspaceMessage>
        {offer.reviewNote && <WorkspaceMessage>{offer.reviewNote}</WorkspaceMessage>}
        {(offer.status === 'disabled' || offer.status === 'rejected') && data.branches.length > 0 &&
          (offer.kind === 'online' || data.inStoreEnabled) && (
          <Button title="Reuse offer details" variant="secondary" onPress={() => {
            setTitle(offer.title); setTerms(offer.terms); setKind(offer.kind);
            setBranchId(data.branches.some(branch => branch.id === offer.branch.id) ? offer.branch.id : '');
            setProductId(offer.productId ?? ''); setQuantity(offer.quantity ? String(offer.quantity) : '');
            publish.reset();
          }} />
        )}
        {offer.kind === 'in_store' && <WorkspaceMessage>{offer.claimCount} claims · {offer.redemptionCount} redeemed</WorkspaceMessage>}
        {(offer.status === 'active' || offer.status === 'pending_review') && <Button title="Disable offer" variant="destructive"
          disabled={disable.isPending} onPress={() => Alert.alert('Disable offer?', offer.title, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Disable offer', style: 'destructive', onPress: () => disable.mutate(offer.id) },
          ])} />}
      </WorkspaceCard>)}
    </>}
  </>;
}
