import React, { useRef, useState } from 'react';
import { Image, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateShopQuoteEnquiry, ShopQuoteEnquiry, ShopQuoteMerchant } from '@anticlock/contracts';
import {
  BusinessWorkspace, WorkspaceCard, WorkspaceField, WorkspaceMessage,
} from '@/features/business-profile/components/BusinessWorkspace';
import { formatPaise } from '@/features/payments/paymentApi';
import { pickProfilePhoto, type PickedProfilePhoto } from '@/features/profile/utils/profilePhoto';
import { apiRequest, getApiToken } from '@/shared/api/client';
import type { CreateChannelResponse } from '@/shared/api/messagesClient';
import { uploadContentMedia } from '@/shared/api/publishingHooks';
import { createAnalyticsEventId } from '@/shared/api/reelAnalytics';
import { useProductCategoriesQuery, useShopMerchantCatalogQuery } from '@/shared/api/shopHooks';
import { Button } from '@/shared/components/Button';
import { useAuth } from '@/shared/context/AuthProvider';
import type { RootStackParamList } from '@/shared/navigation/types';

const endpoint = '/v1/shop/quotes';
const send = <T,>(path: string, data: unknown, method = 'POST') => apiRequest<T>(path, { method, body: JSON.stringify(data) });
const activeAccount = (id?: string) => Boolean(id && id !== 'temporary-guest');
const quoteKey = (id?: string) => ['shop-quotes', id] as const;
const message = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';
type Navigation = NativeStackNavigationProp<RootStackParamList>;

function errorOrLoading(query: { isLoading: boolean; error: Error | null; refetch: () => unknown }) {
  if (query.isLoading) return <WorkspaceMessage>Loading…</WorkspaceMessage>;
  if (query.error) return <>
    <WorkspaceMessage error>{message(query.error)}</WorkspaceMessage>
    <Button title="Retry" variant="secondary" onPress={() => { void query.refetch(); }} />
  </>;
  return null;
}

export function ShopQuoteRequestScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'ShopQuoteRequest'>>();
  const nav = useNavigation<Navigation>();
  const { user } = useAuth();
  const accountId = activeAccount(user?.id) ? user?.id : undefined;
  const queryClient = useQueryClient();
  const categories = useProductCategoriesQuery({ enabled: Boolean(accountId) });
  const [categoryId, setCategoryId] = useState(params?.categoryId ?? '');
  const [locality, setLocality] = useState(params?.area ?? '');
  const [description, setDescription] = useState(params?.search ?? '');
  const [budget, setBudget] = useState('');
  const [photo, setPhoto] = useState<PickedProfilePhoto | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [recipients, setRecipients] = useState<string[]>(params?.providerId ? [params.providerId] : []);
  const [recipientSearch, setRecipientSearch] = useState<{ categoryId: string; locality: string }>();
  const attempt = useRef<{ signature: string; requestId: string } | null>(null);
  const uploaded = useRef<{ photo: PickedProfilePhoto; id: string } | null>(null);
  const shops = useQuery({
    queryKey: [...quoteKey(accountId), 'merchants', recipientSearch],
    enabled: Boolean(accountId && recipientSearch),
    queryFn: ({ signal }) => apiRequest<{ merchants: ShopQuoteMerchant[] }>(
      `${endpoint}/merchants?${new URLSearchParams(recipientSearch)}`, { signal },
    ),
  });
  const visibleRecipients = recipients.filter(id => shops.data?.merchants.some(shop => shop.businessId === id));
  const submit = useMutation({
    mutationFn: async () => {
      if (!recipientSearch || !accountId || !user) throw new Error('Sign in and choose nearby shops.');
      const token = getApiToken();
      const value = budget.trim();
      if (value && (!/^\d+(\.\d{1,2})?$/.test(value) || Number(value) <= 0 || Number(value) * 100 > 2_147_483_647)) {
        throw new Error('Enter a valid budget in rupees.');
      }
      if (photo && uploaded.current?.photo !== photo) {
        const id = await uploadContentMedia(
          { type: 'user', id: accountId, name: user.displayName ?? 'Member', avatarUrl: null },
          { kind: 'image', ...photo, localUri: photo.uri }, 'only_me', undefined,
        );
        uploaded.current = { photo, id };
      }
      if (!token || token !== getApiToken()) throw new Error('Your account changed. Reopen Shop to continue.');
      const details = {
        ...recipientSearch, description: description.trim(),
        budgetPaise: value ? Math.round(Number(value) * 100) : undefined,
        photoId: photo ? uploaded.current?.id : undefined,
        businessIds: [...visibleRecipients].sort(),
      };
      const signature = JSON.stringify(details);
      if (attempt.current?.signature !== signature) attempt.current = { signature, requestId: createAnalyticsEventId() };
      const payload: CreateShopQuoteEnquiry = { ...details, requestId: attempt.current.requestId };
      return send<{ enquiry: ShopQuoteEnquiry }>(endpoint, payload);
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: quoteKey(accountId) });
      nav.replace('ShopQuoteDetail', { enquiryId: data.enquiry.id });
    },
  });

  const choosePhoto = async () => {
    setPicking(true);
    setError('');
    try {
      const selected = await pickProfilePhoto('library');
      if (selected) setPhoto(selected);
    } catch (failure) { setError(message(failure)); }
    finally { setPicking(false); }
  };
  const editSearch = () => {
    setRecipientSearch(undefined);
    setRecipients(params?.providerId ? [params.providerId] : []);
    submit.reset();
  };

  return <BusinessWorkspace title="Get local quotes" busy={submit.isPending}>
    <Button title="My enquiries" variant="secondary" onPress={() => nav.navigate('ShopQuotes')} />
    {!accountId ? <WorkspaceMessage>Sign in to ask nearby shops for a quote.</WorkspaceMessage> : <>
      <WorkspaceCard title="What are you looking for?">
        <WorkspaceField label="Town or locality" value={locality} maxLength={100} onChangeText={value => { setLocality(value); editSearch(); }} disabled={submit.isPending} />
        {errorOrLoading(categories)}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {categories.data?.map(category => <Button key={category.id} title={category.name}
            variant={categoryId === category.id ? 'primary' : 'secondary'} disabled={submit.isPending}
            onPress={() => { setCategoryId(category.id); editSearch(); }} />)}
        </View>
        <WorkspaceField label="Describe what you need" value={description} maxLength={1500} multiline onChangeText={setDescription} disabled={submit.isPending} />
        <WorkspaceField label="Budget in ₹ (optional)" value={budget} keyboardType="decimal-pad" onChangeText={setBudget} disabled={submit.isPending} />
        <Button title={photo ? 'Replace photo' : 'Add a photo'} variant="secondary" onPress={() => void choosePhoto()}
          loading={picking} disabled={submit.isPending || picking} />
        {photo && <>
          <Image accessibilityLabel="Selected enquiry photo" source={{ uri: photo.uri }} style={{ width: 112, height: 88, borderRadius: 8 }} />
          <Button title="Remove photo" variant="ghost" onPress={() => setPhoto(null)} disabled={submit.isPending || picking} />
        </>}
        {error ? <WorkspaceMessage error>{error}</WorkspaceMessage> : null}
        <Button title="Find eligible shops" disabled={!categoryId || !locality.trim() || submit.isPending}
          onPress={() => setRecipientSearch({ categoryId, locality: locality.trim() })} />
      </WorkspaceCard>
      {recipientSearch ? <WorkspaceCard title="Choose shops to receive your enquiry">
        {errorOrLoading(shops)}
        {shops.data?.merchants.length === 0 ? <WorkspaceMessage>No eligible shops in this locality. Try another town or category.</WorkspaceMessage> : null}
        {shops.data?.merchants.map(shop => {
          const selected = visibleRecipients.includes(shop.businessId);
          return <Button key={shop.businessId}
            title={`${selected ? '✓ ' : ''}${shop.name} · ${shop.locality}`}
            accessibilityLabel={`${selected ? 'Remove' : 'Select'} ${shop.name}`}
            variant={selected ? 'primary' : 'secondary'} disabled={submit.isPending || (!selected && visibleRecipients.length >= 5)}
            onPress={() => setRecipients(current => selected
              ? current.filter(id => id !== shop.businessId)
              : [...current.filter(id => visibleRecipients.includes(id)), shop.businessId])} />;
        })}
        {submit.error ? <WorkspaceMessage error>{message(submit.error)}</WorkspaceMessage> : null}
        <Button title={`Send enquiry to ${visibleRecipients.length} ${visibleRecipients.length === 1 ? 'shop' : 'shops'}`}
          disabled={visibleRecipients.length === 0 || description.trim().length < 3 || picking || submit.isPending}
          loading={submit.isPending} onPress={() => submit.mutate()} />
      </WorkspaceCard> : null}
    </>}
  </BusinessWorkspace>;
}

export function ShopQuotesScreen() {
  const nav = useNavigation<Navigation>();
  const { user } = useAuth();
  const signedIn = activeAccount(user?.id);
  const query = useQuery({
    queryKey: [...quoteKey(user?.id), 'buyer'], enabled: signedIn,
    queryFn: ({ signal }) => apiRequest<{ enquiries: ShopQuoteEnquiry[] }>(endpoint, { signal }),
  });
  return <BusinessWorkspace title="My enquiries">
    <Button title="Get local quotes" onPress={() => nav.navigate('ShopQuoteRequest', {})} />
    {!signedIn && <WorkspaceMessage>Sign in to view your enquiries.</WorkspaceMessage>}
    {errorOrLoading(query)}
    {query.data?.enquiries.length === 0 && <WorkspaceMessage>Enquiries you send to shops appear here.</WorkspaceMessage>}
    {query.data?.enquiries.map(item => <WorkspaceCard key={item.id} title={item.description}>
      <WorkspaceMessage>{item.recipients.filter(recipient => recipient.reply).length} of {item.recipients.length} shops replied</WorkspaceMessage>
      <Button title="View replies" variant="secondary" onPress={() => nav.navigate('ShopQuoteDetail', { enquiryId: item.id })} />
    </WorkspaceCard>)}
  </BusinessWorkspace>;
}

const availabilityLabels = { in_stock: 'In stock', on_request: 'On request', unavailable: 'Unavailable' };

export function ShopQuoteDetailScreen() {
  const { params: { enquiryId, providerId } } = useRoute<RouteProp<RootStackParamList, 'ShopQuoteDetail'>>();
  const nav = useNavigation<Navigation>();
  const { user } = useAuth();
  const client = useQueryClient();
  const path = providerId ? `${endpoint}/merchant/${providerId}/${enquiryId}` : `${endpoint}/${enquiryId}`;
  const key = [...quoteKey(user?.id), path];
  const query = useQuery({
    queryKey: key, enabled: activeAccount(user?.id),
    queryFn: ({ signal }) => apiRequest<{ enquiry: ShopQuoteEnquiry }>(path, { signal }),
    refetchInterval: 15_000,
  });
  const item = query.data?.enquiry;
  const [price, setPrice] = useState('');
  const [availability, setAvailability] = useState<keyof typeof availabilityLabels>('in_stock');
  const [fulfillment, setFulfillment] = useState<'pickup' | 'delivery'>('pickup');
  const [hours, setHours] = useState('24');
  const [productId, setProductId] = useState('');
  const replyAttempt = useRef<{ signature: string; expiresAt: string } | null>(null);
  const mutation = useMutation({
    mutationFn: async (action: { type: 'select' | 'chat'; businessId: string; replyId: string } | { type: 'reply' }) => {
      if (action.type === 'chat') {
        const chat = await send<CreateChannelResponse>(`${path}/chat`, { businessId: action.businessId });
        nav.navigate('Thread', { channelId: chat.channelId, conversationId: chat.channelId, profile: chat.profile });
        return;
      }
      if (action.type === 'select') {
        return send<{ enquiry: ShopQuoteEnquiry }>(`${path}/selection`, { businessId: action.businessId, replyId: action.replyId }, 'PUT');
      }
      const pricePaise = Math.round(Number(price) * 100);
      if (!/^\d+(\.\d{1,2})?$/.test(price.trim()) || pricePaise < 100 || pricePaise > 2_147_483_647 ||
        !/^\d{1,3}$/.test(hours) || Number(hours) < 1 || Number(hours) > 168) {
        throw new Error('Enter a price of at least ₹1 and a validity of 1 to 168 hours.');
      }
      if (!item || Date.parse(item.expiresAt) <= Date.now()) throw new Error('This enquiry has closed.');
      const payload = {
        pricePaise, availability, fulfillment,
        ...(productId && availability === 'in_stock' && fulfillment === 'delivery' ? { productId } : {}),
      };
      const signature = JSON.stringify([user?.id, path, payload, hours]);
      if (replyAttempt.current?.signature !== signature) {
        const expiry = Math.min(Date.now() + Number(hours) * 3_600_000, Date.parse(item.expiresAt));
        replyAttempt.current = { signature, expiresAt: new Date(expiry).toISOString() };
      }
      return send<{ enquiry: ShopQuoteEnquiry }>(`${path}/reply`, {
        ...payload, expiresAt: replyAttempt.current.expiresAt,
      }, 'PUT');
    },
    onSuccess: data => {
      if (data) {
        client.setQueryData(key, data);
        void client.invalidateQueries({ queryKey: quoteKey(user?.id) });
      }
    },
  });
  const merchantProducts = useShopMerchantCatalogQuery(providerId, user?.id,
    Boolean(item?.acceptingReplies && fulfillment === 'delivery' && availability === 'in_stock'));
  const quoteProducts = merchantProducts.data?.pages.flatMap(page => page.products).filter(product =>
    product.categoryId === item?.categoryId && product.fulfillmentType === 'physical' &&
    product.reviewStatus === 'approved' && product.status === 'published' && product.requestedVisibility === 'public');
  const token = getApiToken();

  return <BusinessWorkspace title={providerId ? 'Customer enquiry' : 'Quote replies'} busy={mutation.isPending}>
    {!activeAccount(user?.id) && <WorkspaceMessage>Sign in to view this enquiry.</WorkspaceMessage>}
    {errorOrLoading(query)}
    {item && <>
      <WorkspaceCard title={item.description}>
        <WorkspaceMessage>{item.locality}{item.budgetPaise ? ` · Budget ${formatPaise(item.budgetPaise)}` : ''}</WorkspaceMessage>
        <WorkspaceMessage>Enquiry closes {new Date(item.expiresAt).toLocaleString()}</WorkspaceMessage>
        {item.photoUrl && token && <Image accessibilityLabel="Enquiry photo"
          source={{ uri: item.photoUrl, headers: { Authorization: `Bearer ${token}` }, cache: 'reload' }}
          style={{ width: '100%', height: 220, borderRadius: 10 }} resizeMode="contain" />}
        <Button title="Refresh replies" variant="ghost" onPress={() => void query.refetch()} />
      </WorkspaceCard>
      {item.recipients.map(recipient => {
        const reply = recipient.reply;
        const selected = item.selectedBusinessId === recipient.businessId;
        const valid = Boolean(reply && reply.availability !== 'unavailable' && Date.parse(reply.expiresAt) > Date.now() &&
          Date.parse(item.expiresAt) > Date.now());
        return <WorkspaceCard key={recipient.id} title={recipient.name}>
          {reply ? <>
            <WorkspaceMessage>{formatPaise(reply.pricePaise)} · {availabilityLabels[reply.availability]} · {reply.fulfillment === 'pickup' ? 'Pickup' : 'Delivery'}</WorkspaceMessage>
            <WorkspaceMessage>Valid until {new Date(reply.expiresAt).toLocaleString()}</WorkspaceMessage>
          </> : <WorkspaceMessage>Awaiting a reply</WorkspaceMessage>}
          {selected && <WorkspaceMessage>Selected shop</WorkspaceMessage>}
          {!providerId && reply && valid && !item.selectedBusinessId && <Button title="Choose shop"
            disabled={mutation.isPending} onPress={() => mutation.mutate({ type: 'select', businessId: recipient.businessId, replyId: reply.id })} />}
          {!providerId && reply && selected && <>
            <Button title="Open private chat" variant="secondary" disabled={mutation.isPending}
              onPress={() => mutation.mutate({ type: 'chat', businessId: recipient.businessId, replyId: reply.id })} />
            {valid && recipient.checkoutEligible && reply.productId && <Button title="Review quote purchase"
              onPress={() => nav.navigate('Checkout', {
                quote: { recipientId: recipient.id, productId: reply.productId!, pricePaise: reply.pricePaise, name: item.description },
              })} />}
          </>}
        </WorkspaceCard>;
      })}
      {providerId && item.acceptingReplies && Date.parse(item.expiresAt) > Date.now() && <WorkspaceCard title="Send a quote">
        <WorkspaceField label="Price in ₹" value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(Object.keys(availabilityLabels) as Array<keyof typeof availabilityLabels>).map(value =>
            <Button key={value} title={availabilityLabels[value]} variant={availability === value ? 'primary' : 'secondary'} onPress={() => setAvailability(value)} />)}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(['pickup', 'delivery'] as const).map(value => <Button key={value}
            title={value === 'pickup' ? 'Pickup' : 'Delivery'} variant={fulfillment === value ? 'primary' : 'secondary'} onPress={() => setFulfillment(value)} />)}
        </View>
        {fulfillment === 'delivery' && availability === 'in_stock' && <>
          <WorkspaceMessage>Link a product to let the buyer pay the quoted price in Shop.</WorkspaceMessage>
          {errorOrLoading(merchantProducts)}
          {quoteProducts?.map(product => <Button key={product.id} title={product.name}
            variant={productId === product.id ? 'primary' : 'secondary'}
            onPress={() => setProductId(productId === product.id ? '' : product.id)} />)}
          {merchantProducts.hasNextPage && <Button title="Load more products" variant="secondary"
            loading={merchantProducts.isFetchingNextPage} onPress={() => void merchantProducts.fetchNextPage()} />}
        </>}
        <WorkspaceField label="Valid for (hours)" value={hours} onChangeText={setHours} keyboardType="number-pad" />
        <Button title="Send quote" disabled={mutation.isPending || !price.trim()} loading={mutation.isPending}
          onPress={() => mutation.mutate({ type: 'reply' })} />
      </WorkspaceCard>}
      {mutation.error && <WorkspaceMessage error>{message(mutation.error)}</WorkspaceMessage>}
    </>}
  </BusinessWorkspace>;
}

export function ShopMerchantQuotesScreen() {
  const { params: { providerId } } = useRoute<RouteProp<RootStackParamList, 'ShopMerchantQuotes'>>();
  const { user } = useAuth();
  const nav = useNavigation<Navigation>();
  const query = useQuery({
    queryKey: [...quoteKey(user?.id), 'merchant', providerId],
    enabled: activeAccount(user?.id),
    queryFn: ({ signal }) => apiRequest<{ enquiries: ShopQuoteEnquiry[] }>(`${endpoint}/merchant/${providerId}`, { signal }),
    refetchInterval: 15_000,
  });
  return <BusinessWorkspace title="Enquiry inbox">
    {errorOrLoading(query)}
    {query.data?.enquiries.length === 0 && <WorkspaceMessage>No enquiries yet.</WorkspaceMessage>}
    {query.data?.enquiries.map(item => <WorkspaceCard key={item.id} title={item.description}>
      <WorkspaceMessage>{item.locality} · {item.recipients[0]?.reply ? 'Replied' : 'Awaiting your quote'}</WorkspaceMessage>
      <Button title="Open enquiry" variant="secondary" onPress={() => nav.navigate('ShopQuoteDetail', { enquiryId: item.id, providerId })} />
    </WorkspaceCard>)}
  </BusinessWorkspace>;
}
