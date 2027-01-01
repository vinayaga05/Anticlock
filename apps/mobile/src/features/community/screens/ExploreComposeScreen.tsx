import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Image,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { AppHeader } from '@/shared/components/AppHeader';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { FilterPills } from '@/shared/components/FilterPills';
import { PostingAsCard } from '@/shared/publishing/PostingAsCard';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { resolveComposePublisher, type ComposePublisherRef } from '../composePublisher';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { LocationPickerButton } from '@/shared/location/LocationPickerButton';
import { addressInArea, locationLabel } from '@/shared/location/locationLabel';
import type { LocationSelection } from '@/shared/location/locationData';
import { RootStackParamList } from '@/shared/navigation/types';
import {
  useCreateExploreEventMutation,
  useExploreEventQuery,
  useSubmitExploreEventMutation,
  useUpdateExploreEventMutation,
} from '@/shared/api/exploreHooks';
import {
  useCreateUserProductMutation,
  useProductCategoriesQuery,
  useProductQuery,
  useSubmitUserProductMutation,
  useUpdateUserProductMutation,
} from '@/shared/api/shopHooks';
import { useServiceCategoriesQuery } from '@/shared/api/hooks';
import { uploadContentMedia } from '@/shared/api/publishingHooks';
import {
  createCoverUploadFile,
  createVideoUploadFile,
  pickClipCover,
  pickClipVideo,
  type PickedClipCover,
  type PickedClipVideo,
} from '@/features/reels/media/clipMediaPicker';

type Props = {
  kind: 'event' | 'product';
  challengeId?: string;
  itemId?: string;
  publisherProfileId?: string;
  publisherProfileType?: 'personal' | 'business';
  shopProviderId?: string;
};
type Visibility = 'followers_only' | 'public';

const VISIBILITY = [
  { id: 'followers_only', label: 'Followers only' },
  { id: 'public', label: 'Public after approval' },
];

function tomorrowIso(hoursFromNow = 24) {
  return new Date(Date.now() + hoursFromNow * 60 * 60 * 1000).toISOString();
}

export function ExploreComposeScreen({ kind, challengeId, itemId, publisherProfileId, publisherProfileType, shopProviderId }: Props) {
  const isEvent = kind === 'event';
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const activeProfiles = useActiveProfile();
  const [selectedPublisher, setSelectedPublisher] = useState<ComposePublisherRef | null>(
    shopProviderId ? { id: shopProviderId, type: 'business' } : publisherProfileId ? { id: publisherProfileId, type: publisherProfileType } : null,
  );
  const eligibleIdentities = activeProfiles.identities.filter(item => shopProviderId
    ? item.id === shopProviderId && identityProfileType(item) === 'business' && (item.role === 'owner' || item.role === 'admin')
    : item.role !== 'analyst');
  const identity = resolveComposePublisher(eligibleIdentities, activeProfiles.active, selectedPublisher);
  const eventCategories = useServiceCategoriesQuery('tours_events', []);
  const productCategories = useProductCategoriesQuery();
  const createEvent = useCreateExploreEventMutation();
  const updateEvent = useUpdateExploreEventMutation();
  const submitEvent = useSubmitExploreEventMutation();
  const createProduct = useCreateUserProductMutation();
  const updateProduct = useUpdateUserProductMutation();
  const submitProduct = useSubmitUserProductMutation();
  const existingEvent = useExploreEventQuery(isEvent ? itemId ?? '' : '');
  const existingProduct = useProductQuery(!isEvent ? itemId ?? '' : '');

  const categories = useMemo(
    () => (isEvent ? eventCategories.data : productCategories.data) ?? [],
    [isEvent, eventCategories.data, productCategories.data],
  );
  const [categoryId, setCategoryId] = useState('');
  const selectedCategoryId = categoryId || categories[0]?.id || '';
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [visibility, setVisibility] = useState<Visibility>(shopProviderId ? 'public' : 'followers_only');
  const [condition, setCondition] = useState<'new' | 'used'>(shopProviderId ? 'new' : 'used');
  const [startAt, setStartAt] = useState(tomorrowIso());
  const [endAt, setEndAt] = useState(tomorrowIso(26));
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
  );
  const [venueType, setVenueType] = useState<'physical' | 'online' | 'hybrid'>('physical');
  const [location, setLocation] = useState(user?.location ?? '');
  const [eventArea, setEventArea] = useState<LocationSelection | null>(null);
  const [onlineUrl, setOnlineUrl] = useState('');
  const [ticketType, setTicketType] = useState<'free' | 'paid' | 'registration_required'>('free');
  const [capacity, setCapacity] = useState('20');
  const [price, setPrice] = useState('');
  const [inventory, setInventory] = useState('1');
  const [compareAtPrice, setCompareAtPrice] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'shipping' | 'pickup'>('shipping');
  const [pickupDetails, setPickupDetails] = useState('');
  const [pickupArea, setPickupArea] = useState<LocationSelection | null>(null);
  const [contactName, setContactName] = useState(user?.displayName ?? '');
  const [contactPhone, setContactPhone] = useState(user?.phone ?? '');
  const [contactEmail, setContactEmail] = useState('');
  const [photo, setPhoto] = useState<PickedClipCover | null>(null);
  const [video, setVideo] = useState<PickedClipVideo | null>(null);
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [recordId, setRecordId] = useState<string | null>(itemId ?? null);
  const [hydratedId, setHydratedId] = useState<string | null>(null);
  const [existingMediaUrl, setExistingMediaUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);

  const categoryPills = useMemo(
    () => categories.slice(0, 12).map(category => ({ id: category.id, label: category.name })),
    [categories],
  );
  const inputStyle = [styles.input, {
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    color: theme.colors.textPrimary,
    borderRadius: theme.radius.md,
  }];

  useEffect(() => {
    if (!itemId || hydratedId === itemId) return;
    if (isEvent && existingEvent.data) {
      const event = existingEvent.data;
      setSelectedPublisher({ id: event.publisherProfileId, type: event.publisherProfileType });
      setTitle(event.title);
      setDescription(event.description);
      setCategoryId(event.categoryId);
      setTags(event.tags.join(', '));
      setVisibility(event.requestedVisibility);
      setStartAt(event.startsAt);
      setEndAt(event.endsAt);
      setTimezone(event.timezone);
      setVenueType(event.venueType);
      setLocation(event.location?.address ?? event.location?.name ?? '');
      setOnlineUrl(event.onlineUrl ?? '');
      setTicketType(event.ticketType);
      setCapacity(String(event.capacity));
      setPrice(event.price ? String(event.price / 100) : '');
      setContactName(event.contact.name);
      setContactPhone(event.contact.phone ?? '');
      setContactEmail(event.contact.email ?? '');
      setMediaIds(event.media.map(media => media.id));
      setExistingMediaUrl(event.media[0]?.url ?? null);
      setHydratedId(itemId);
    }
    if (!isEvent && existingProduct.data) {
      const product = existingProduct.data;
      if (shopProviderId && (product.publisherProfileId !== shopProviderId || product.publisherProfileType !== 'business')) return;
      if (!shopProviderId && product.publisherProfileId) {
        setSelectedPublisher({ id: product.publisherProfileId, type: product.publisherProfileType ?? undefined });
      }
      const metadata = product.metadata ?? {};
      const delivery = Array.isArray(metadata.deliveryMethods)
        ? metadata.deliveryMethods[0]
        : 'shipping';
      const contact = typeof metadata.contact === 'object' && metadata.contact
        ? metadata.contact as { name?: string; phone?: string; email?: string }
        : {};
      setTitle(product.name);
      setDescription(product.description ?? '');
      setCategoryId(product.categoryId);
      setTags(Array.isArray(metadata.tags) ? metadata.tags.join(', ') : '');
      setVisibility(shopProviderId ? 'public' : product.requestedVisibility);
      setCondition(metadata.condition === 'new' ? 'new' : 'used');
      setPrice(String(product.price / 100));
      setCompareAtPrice(product.compareAtPrice ? String(product.compareAtPrice / 100) : '');
      setInventory(String(product.inventory));
      setDeliveryMethod(delivery === 'pickup' ? 'pickup' : 'shipping');
      setPickupDetails(typeof metadata.pickupDetails === 'string' ? metadata.pickupDetails : '');
      setContactName(contact.name ?? '');
      setContactPhone(contact.phone ?? '');
      setContactEmail(contact.email ?? '');
      setMediaIds(product.images.map(image => image.id));
      setExistingMediaUrl(product.images[0]?.url ?? null);
      setHydratedId(itemId);
    }
  }, [existingEvent.data, existingProduct.data, hydratedId, isEvent, itemId, shopProviderId]);

  const selectIdentity = (id: string) => {
    if (shopProviderId) return;
    const selected = activeProfiles.identities.find(item => item.id === id);
    if (selected && selected.role !== 'analyst') {
      setSelectedPublisher({ id: selected.id, type: identityProfileType(selected) });
      activeProfiles.setActive(selected);
    }
  };

  async function pickPhoto() {
    try {
      const result = await pickClipCover();
      if (result) {
        setPhoto(result);
        setMediaIds([]);
        setExistingMediaUrl(null);
      }
    } catch (error) {
      Alert.alert('Could not select image', error instanceof Error ? error.message : 'Please try again.');
    }
  }

  async function pickVideo() {
    try {
      const result = await pickClipVideo();
      if (result) {
        setVideo(result);
        setMediaIds([]);
        setExistingMediaUrl(null);
      }
    } catch (error) {
      Alert.alert('Could not select video', error instanceof Error ? error.message : 'Please try again.');
    }
  }

  function validationError() {
    if (itemId && hydratedId !== itemId) return 'Wait for your saved submission to load.';
    if (!identity) return activeProfiles.isLoading
      ? 'Wait for your publishing profiles to load.'
      : 'This publishing profile is unavailable. Choose a profile you can publish from.';
    if (!title.trim()) return `Add a ${isEvent ? 'title' : 'product name'}.`;
    if (!description.trim()) return 'Add a description.';
    if (!selectedCategoryId) return 'Choose a category.';
    if (!photo && !video && mediaIds.length === 0) return 'Add an image or video.';
    if (!contactName.trim() || (!contactPhone.trim() && !contactEmail.trim())) return 'Add public contact details.';
    if (isEvent) {
      if (!Number.isFinite(Date.parse(startAt)) || !Number.isFinite(Date.parse(endAt))) return 'Use valid ISO date/time values.';
      if (Date.parse(endAt) <= Date.parse(startAt)) return 'End time must be after start time.';
      if (venueType !== 'online' && !location.trim()) return 'Add the event location.';
      if (venueType !== 'online' && (location.trim().length > 200 || addressInArea(location, eventArea).length > 500)) return 'Shorten the event location.';
      if (venueType !== 'physical' && !onlineUrl.trim()) return 'Add the online event link.';
      if (Number(capacity) < 1) return 'Capacity must be at least 1.';
      if (ticketType === 'paid' && Number(price) <= 0) return 'Add a valid paid ticket price.';
    } else {
      if (Number(price) <= 0) return 'Add a valid product price.';
      if (Number(inventory) < 0) return 'Stock cannot be negative.';
      if (deliveryMethod === 'pickup' && !pickupDetails.trim()) return 'Add pickup details.';
      if (deliveryMethod === 'pickup' && addressInArea(pickupDetails, pickupArea).length > 500) return 'Shorten the pickup details.';
    }
    return null;
  }

  async function ensureUploads() {
    if (mediaIds.length) return mediaIds;
    if (!identity) throw new Error('Publishing profile unavailable.');
    const files = [
      ...(photo ? [await createCoverUploadFile(photo)] : []),
      ...(video ? [await createVideoUploadFile(video)] : []),
    ];
    const ids: string[] = [];
    for (let index = 0; index < files.length; index += 1) {
      ids.push(await uploadContentMedia(identity, files[index]!, 'followers', undefined, {
        onProgress: fraction => setProgress(Math.round(((index + fraction) / files.length) * 70)),
      }));
    }
    setMediaIds(ids);
    return ids;
  }

  async function persist(shouldSubmit: boolean) {
    const error = validationError();
    if (error) {
      Alert.alert('Check your submission', error);
      return;
    }
    if (!identity) return;
    setSelectedPublisher({ id: identity.id, type: identityProfileType(identity) });
    setBusy(true);
    try {
      const uploaded = await ensureUploads();
      setProgress(80);
      const tagValues = [...new Set(tags.split(',').map(tag => tag.trim().toLowerCase()).filter(Boolean))];
      let savedId = recordId;
      if (isEvent) {
        const input = {
          title: title.trim(),
          description: description.trim(),
          categoryId: selectedCategoryId,
          tags: tagValues,
          startsAt: new Date(startAt).toISOString(),
          endsAt: new Date(endAt).toISOString(),
          timezone: timezone.trim(),
          venueType,
          location: venueType === 'online' ? null : {
            name: location.trim(),
            address: addressInArea(location, eventArea),
          },
          onlineUrl: venueType === 'physical' ? null : onlineUrl.trim(),
          ticketType,
          capacity: Number(capacity),
          price: ticketType === 'paid' ? Math.round(Number(price) * 100) : 0,
          currency: 'INR',
          contact: {
            name: contactName.trim(),
            ...(contactEmail.trim() ? { email: contactEmail.trim() } : {}),
            ...(contactPhone.trim() ? { phone: contactPhone.trim() } : {}),
          },
          requestedVisibility: visibility,
          mediaIds: uploaded,
          ...(challengeId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(challengeId)
            ? { challengeId }
            : {}),
        } as const;
        if (savedId) {
          await updateEvent.mutateAsync({ id: savedId, update: input });
        } else {
          const saved = await createEvent.mutateAsync({
            ...input,
            publisherProfileId: identity.id,
            publisherProfileType: identityProfileType(identity),
          });
          savedId = saved.id;
          setRecordId(saved.id);
        }
        if (shouldSubmit) await submitEvent.mutateAsync(savedId!);
      } else {
        const deliveryMethods: Array<'shipping' | 'pickup'> = [deliveryMethod];
        const input = {
          categoryId: selectedCategoryId,
          name: title.trim(),
          description: description.trim(),
          price: Math.round(Number(price) * 100),
          compareAtPrice: compareAtPrice.trim() ? Math.round(Number(compareAtPrice) * 100) : null,
          inventory: Number(inventory),
          ...(shopProviderId ? { condition } : {}),
          imageIds: uploaded,
          tags: tagValues,
          requestedVisibility: visibility,
          deliveryMethods,
          pickupDetails: deliveryMethod === 'pickup' ? addressInArea(pickupDetails, pickupArea) : null,
          contact: {
            name: contactName.trim(),
            ...(contactEmail.trim() ? { email: contactEmail.trim() } : {}),
            ...(contactPhone.trim() ? { phone: contactPhone.trim() } : {}),
          },
        };
        if (savedId) {
          await updateProduct.mutateAsync({ id: savedId, update: input });
        } else {
          const saved = await createProduct.mutateAsync({
            ...input,
            publisherProfileId: identity.id,
            publisherProfileType: identityProfileType(identity),
          });
          savedId = saved.id;
          setRecordId(saved.id);
        }
        if (shouldSubmit) await submitProduct.mutateAsync(savedId!);
      }
      setProgress(100);
      Alert.alert(
        shouldSubmit ? 'Submitted for review' : 'Draft saved',
        shouldSubmit
          ? `${title.trim()} is stored in Knock and waiting for Admin review.`
          : `Draft ${savedId} is stored in Knock.`,
        shouldSubmit ? [{ text: 'Done', onPress: () => shopProviderId ? navigation.goBack() : navigation.popToTop() }] : undefined,
      );
    } catch (caught) {
      Alert.alert('Could not save', caught instanceof Error ? caught.message : 'Please try again.');
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }

  function goBack() {
    if (busy) return;
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Main', { screen: 'Community' });
  }

  return (
    <ScreenContainer
      tabAware={false}
      padded={false}
      edges={['top', 'bottom', 'left', 'right']}
      contentStyle={styles.screen}
    >
      <View
        style={[styles.header, { borderBottomColor: theme.colors.borderSoft }]}
      >
        <AppHeader
          title={
            isEvent ? 'Create Event' : itemId ? 'Edit product' : 'Add product'
          }
          showBrand={false}
          showActions={false}
          onBack={goBack}
        />
      </View>
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.form}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {!isEvent && !shopProviderId ? (
          <Text
            style={[
              theme.typography.body,
              { color: theme.colors.textSecondary },
            ]}
          >
            Give your pre-loved finds a new home.
          </Text>
        ) : null}
        <PostingAsCard
          identities={eligibleIdentities}
          identity={identity}
          onSelect={selectIdentity}
          isLoading={activeProfiles.isLoading}
          fallbackApplied={
            selectedPublisher
              ? !identity && !activeProfiles.isLoading
              : activeProfiles.fallbackApplied
          }
          disabled={busy || Boolean(recordId) || Boolean(shopProviderId)}
        />
        {selectedPublisher && !identity && !activeProfiles.isLoading ? (
          <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>
            {shopProviderId ? 'This shop is unavailable for editing.' : 'This publishing profile is unavailable. Go back or choose an available profile before continuing.'}
          </Text>
        ) : null}
        {isEvent ? (
          <>
            <FilterPills
              pills={VISIBILITY}
              activeId={visibility}
              onChange={id => setVisibility(id as Visibility)}
            />
            <Card style={{ gap: 12 }}>
              <Field label="Event title">
                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  style={inputStyle}
                  placeholder="Weekend Cycling Meetup"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
              <Field label="Description">
                <TextInput
                  value={description}
                  onChangeText={setDescription}
                  style={[inputStyle, styles.multiline]}
                  multiline
                  placeholder="Tell people what to expect"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
              <Field label="Category">
                {categoryPills.length ? (
                  <FilterPills
                    pills={categoryPills}
                    activeId={selectedCategoryId}
                    onChange={setCategoryId}
                  />
                ) : (
                  <Text style={{ color: theme.colors.error }}>
                    No active categories are available.
                  </Text>
                )}
              </Field>
              <Field label="Tags (comma separated)">
                <TextInput
                  value={tags}
                  onChangeText={setTags}
                  style={inputStyle}
                  placeholder="fitness, chennai"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
              <Field label="Media">
                <View style={styles.actionRow}>
                  <Button
                    title={photo ? 'Replace image' : 'Add image'}
                    variant="secondary"
                    onPress={() => void pickPhoto()}
                    disabled={busy}
                  />
                  <Button
                    title={video ? 'Replace video' : 'Add video'}
                    variant="secondary"
                    onPress={() => void pickVideo()}
                    disabled={busy}
                  />
                </View>
                {photo ? (
                  <Image
                    source={{ uri: String(photo.previewSource) }}
                    style={styles.preview}
                  />
                ) : null}
                {!photo && existingMediaUrl ? (
                  <Image
                    source={{ uri: existingMediaUrl }}
                    style={styles.preview}
                  />
                ) : null}
                {video ? (
                  <Text style={{ color: theme.colors.textSecondary }}>
                    Video: {video.filename}
                  </Text>
                ) : null}
              </Field>
              <Field label="Start (ISO date/time)">
                <TextInput
                  value={startAt}
                  onChangeText={setStartAt}
                  style={inputStyle}
                  autoCapitalize="none"
                />
              </Field>
              <Field label="End (ISO date/time)">
                <TextInput
                  value={endAt}
                  onChangeText={setEndAt}
                  style={inputStyle}
                  autoCapitalize="none"
                />
              </Field>
              <Field label="Timezone">
                <TextInput
                  value={timezone}
                  onChangeText={setTimezone}
                  style={inputStyle}
                  autoCapitalize="none"
                />
              </Field>
              <Field label="Venue">
                <FilterPills
                  pills={[
                    { id: 'physical', label: 'Physical' },
                    { id: 'online', label: 'Online' },
                    { id: 'hybrid', label: 'Hybrid' },
                  ]}
                  activeId={venueType}
                  onChange={id => setVenueType(id as typeof venueType)}
                />
              </Field>
              {venueType !== 'online' ? (
                <Field label="Location">
                  <LocationPickerButton label={eventArea ? locationLabel(eventArea) : 'Choose event area'}
                    title="Event area" current={eventArea} currentLabel={location} onSelect={setEventArea} />
                  <TextInput
                    value={location}
                    onChangeText={setLocation}
                    style={inputStyle}
                    placeholder="Venue and address"
                    placeholderTextColor={theme.colors.textTertiary}
                  />
                </Field>
              ) : null}
              {venueType !== 'physical' ? (
                <Field label="Online link">
                  <TextInput
                    value={onlineUrl}
                    onChangeText={setOnlineUrl}
                    style={inputStyle}
                    autoCapitalize="none"
                    placeholder="https://…"
                    placeholderTextColor={theme.colors.textTertiary}
                  />
                </Field>
              ) : null}
              <Field label="Ticket type">
                <FilterPills
                  pills={[
                    { id: 'free', label: 'Free' },
                    { id: 'paid', label: 'Paid' },
                    { id: 'registration_required', label: 'Registration' },
                  ]}
                  activeId={ticketType}
                  onChange={id => setTicketType(id as typeof ticketType)}
                />
              </Field>
              <Field label="Capacity">
                <TextInput
                  value={capacity}
                  onChangeText={setCapacity}
                  style={inputStyle}
                  keyboardType="number-pad"
                />
              </Field>
              {ticketType === 'paid' ? (
                <Field label="Price (₹)">
                  <TextInput
                    value={price}
                    onChangeText={setPrice}
                    style={inputStyle}
                    keyboardType="decimal-pad"
                  />
                </Field>
              ) : null}
              <Field label="Public contact name">
                <TextInput
                  value={contactName}
                  onChangeText={setContactName}
                  style={inputStyle}
                />
              </Field>
              <Field label="Public contact phone">
                <TextInput
                  value={contactPhone}
                  onChangeText={setContactPhone}
                  style={inputStyle}
                  keyboardType="phone-pad"
                />
              </Field>
              <Field label="Public contact email (optional)">
                <TextInput
                  value={contactEmail}
                  onChangeText={setContactEmail}
                  style={inputStyle}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              </Field>
            </Card>
          </>
        ) : (
          <>
            <FormSection
              icon="camera"
              title="Product photos & video"
              subtitle="Add clear photos or a short video of your product."
            >
              {photo || existingMediaUrl ? (
                <Image
                  accessibilityLabel="Product cover preview"
                  source={{
                    uri: photo
                      ? String(photo.previewSource)
                      : existingMediaUrl!,
                  }}
                  style={styles.productPreview}
                  resizeMode="cover"
                />
              ) : (
                <View
                  style={[
                    styles.mediaPlaceholder,
                    {
                      backgroundColor: theme.colors.primarySoft,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <AppIcon
                    name="images"
                    size={32}
                    color={theme.colors.primary}
                  />
                  <Text
                    style={[
                      theme.typography.label,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    Make a great first impression
                  </Text>
                  <Text
                    style={[
                      styles.helper,
                      {
                        color: theme.colors.textSecondary,
                        textAlign: 'center',
                      },
                    ]}
                  >
                    Show the product and its current condition.
                  </Text>
                </View>
              )}
              <View style={styles.mediaActions}>
                <View
                  style={[
                    styles.mediaAction,
                    fontScale > 1.2 && styles.fullWidth,
                  ]}
                >
                  <Button
                    title={photo ? 'Replace image' : 'Add image'}
                    icon="image"
                    variant="secondary"
                    onPress={() => void pickPhoto()}
                    disabled={busy}
                    style={styles.mediaButton}
                  />
                </View>
                <View
                  style={[
                    styles.mediaAction,
                    fontScale > 1.2 && styles.fullWidth,
                  ]}
                >
                  <Button
                    title={video ? 'Replace video' : 'Add video'}
                    icon="video"
                    variant="secondary"
                    onPress={() => void pickVideo()}
                    disabled={busy}
                    style={styles.mediaButton}
                  />
                </View>
              </View>
              {video ? (
                <View style={styles.inlineNote}>
                  <AppIcon
                    name="check-circle"
                    size={18}
                    color={theme.colors.primary}
                  />
                  <Text
                    style={[
                      styles.helper,
                      styles.flex,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {video.filename}
                  </Text>
                </View>
              ) : null}
            </FormSection>
            <FormSection
              icon="package"
              title="Product details"
              subtitle="Help buyers understand what you’re selling."
            >
              <Field label="Product name">
                <TextInput
                  accessibilityLabel="Product name"
                  value={title}
                  onChangeText={setTitle}
                  style={inputStyle}
                  placeholder="Resistance Band Set"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
              <Field label="Description">
                <TextInput
                  accessibilityLabel="Description"
                  value={description}
                  onChangeText={setDescription}
                  style={[inputStyle, styles.multiline]}
                  multiline
                  placeholder="Describe the condition, features and what’s included"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
              {shopProviderId ? (
                <Field label="Condition">
                  <FilterPills
                    pills={[{ id: 'new', label: 'New' }, { id: 'used', label: 'Used' }]}
                    activeId={condition}
                    onChange={value => setCondition(value === 'used' ? 'used' : 'new')}
                  />
                </Field>
              ) : null}
              <Field label="Category">
                {categoryPills.length ? (
                  <FilterPills
                    pills={categoryPills}
                    activeId={selectedCategoryId}
                    onChange={setCategoryId}
                  />
                ) : (
                  <Text
                    accessibilityRole="alert"
                    style={{ color: theme.colors.error }}
                  >
                    No active categories are available.
                  </Text>
                )}
              </Field>
              <Field
                label="Tags"
                hint="Separate tags with commas to help people find your product."
              >
                <TextInput
                  accessibilityLabel="Tags"
                  value={tags}
                  onChangeText={setTags}
                  style={inputStyle}
                  placeholder="fitness, chennai"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
            </FormSection>
            <FormSection icon="coins" title="Pricing & stock">
              <View style={styles.priceRow}>
                <View
                  style={[
                    styles.priceField,
                    fontScale > 1.2 && styles.fullWidth,
                  ]}
                >
                  <Field label="Price (₹)">
                    <TextInput
                      accessibilityLabel="Price in rupees"
                      value={price}
                      onChangeText={setPrice}
                      style={inputStyle}
                      placeholder="0.00"
                      placeholderTextColor={theme.colors.textTertiary}
                      keyboardType="decimal-pad"
                    />
                  </Field>
                </View>
                <View
                  style={[
                    styles.priceField,
                    fontScale > 1.2 && styles.fullWidth,
                  ]}
                >
                  <Field label="Original price (₹)" hint="Optional">
                    <TextInput
                      accessibilityLabel="Original price in rupees, optional"
                      value={compareAtPrice}
                      onChangeText={setCompareAtPrice}
                      style={inputStyle}
                      placeholder="0.00"
                      placeholderTextColor={theme.colors.textTertiary}
                      keyboardType="decimal-pad"
                    />
                  </Field>
                </View>
              </View>
              <Field label="Stock quantity">
                <TextInput
                  accessibilityLabel="Stock quantity"
                  value={inventory}
                  onChangeText={setInventory}
                  style={inputStyle}
                  keyboardType="number-pad"
                />
              </Field>
            </FormSection>
            <FormSection icon="truck" title="Delivery & pickup">
              <FilterPills
                pills={[
                  { id: 'shipping', label: 'Shipping' },
                  { id: 'pickup', label: 'Pickup' },
                ]}
                activeId={deliveryMethod}
                onChange={id => setDeliveryMethod(id as typeof deliveryMethod)}
              />
              {deliveryMethod === 'pickup' ? (
                <Field label="Pickup details">
                  <LocationPickerButton label={pickupArea ? locationLabel(pickupArea) : 'Choose pickup area'}
                    title="Pickup area" current={pickupArea} onSelect={setPickupArea} />
                  <TextInput
                    accessibilityLabel="Pickup details"
                    value={pickupDetails}
                    onChangeText={setPickupDetails}
                    style={[inputStyle, styles.multiline]}
                    multiline
                    placeholder="Area, pickup times and any instructions"
                    placeholderTextColor={theme.colors.textTertiary}
                  />
                </Field>
              ) : (
                <Text
                  style={[styles.helper, { color: theme.colors.textSecondary }]}
                >
                  Arrange shipping details with the buyer.
                </Text>
              )}
            </FormSection>
            <FormSection
              icon="user"
              title="Contact details"
              subtitle="These details will be visible on your listing."
            >
              <Field label="Contact name">
                <TextInput
                  accessibilityLabel="Contact name"
                  value={contactName}
                  onChangeText={setContactName}
                  style={inputStyle}
                  autoComplete="name"
                />
              </Field>
              <Field label="Phone number">
                <TextInput
                  accessibilityLabel="Public contact phone"
                  value={contactPhone}
                  onChangeText={setContactPhone}
                  style={inputStyle}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                />
              </Field>
              <Field
                label="Email address"
                hint="Optional if you provide a phone number."
              >
                <TextInput
                  accessibilityLabel="Public contact email, optional"
                  value={contactEmail}
                  onChangeText={setContactEmail}
                  style={inputStyle}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  placeholder="you@example.com"
                  placeholderTextColor={theme.colors.textTertiary}
                />
              </Field>
            </FormSection>
            <FormSection icon="globe" title="Listing visibility">
              {!shopProviderId ? (
                <FilterPills
                  pills={VISIBILITY}
                  activeId={visibility}
                  onChange={id => setVisibility(id as Visibility)}
                />
              ) : null}
              <View style={styles.inlineNote}>
                <AppIcon
                  name={visibility === 'public' ? 'info' : 'users'}
                  size={18}
                  color={theme.colors.primary}
                />
                <Text
                  style={[
                    styles.helper,
                    styles.flex,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {visibility === 'public'
                    ? 'Public listings are visible after admin approval.'
                    : 'Share this listing with your followers.'}
                </Text>
              </View>
            </FormSection>
          </>
        )}
        {busy ? (
          <Text style={{ color: theme.colors.primary }}>
            Uploading and saving… {progress}%
          </Text>
        ) : null}
        <View style={styles.actions}>
          <Button
            title="Save Draft"
            icon="edit"
            variant="secondary"
            onPress={() => void persist(false)}
            disabled={busy}
          />
          <Button
            title="Submit for Review"
            icon="send"
            onPress={() => void persist(true)}
            disabled={busy}
            loading={busy}
          />
        </View>
      </KeyboardAwareScrollView>
    </ScreenContainer>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text
        style={[theme.typography.label, { color: theme.colors.textPrimary }]}
      >
        {label}
      </Text>
      {children}
      {hint ? (
        <Text style={[styles.helper, { color: theme.colors.textSecondary }]}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

function FormSection({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <Card elevated={false} style={styles.section}>
      <View style={styles.sectionHeading}>
        <View
          style={[
            styles.sectionIcon,
            { backgroundColor: theme.colors.primarySoft },
          ]}
        >
          <AppIcon name={icon} size={20} color={theme.colors.primary} />
        </View>
        <View style={styles.flex}>
          <Text
            accessibilityRole="header"
            style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              style={[
                styles.helper,
                { color: theme.colors.textSecondary, marginTop: 4 },
              ]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {children}
    </Card>
  );
}

export function CreateExploreEventScreen() {
  const route = useRoute<RouteProp<RootStackParamList, 'CreateExploreEvent'>>();
  return (
    <ExploreComposeScreen
      kind="event"
      challengeId={route.params?.challengeId}
      itemId={route.params?.itemId}
      publisherProfileId={route.params?.publisherProfileId}
      publisherProfileType={route.params?.publisherProfileType}
    />
  );
}

export function CreateExploreProductScreen() {
  const route =
    useRoute<RouteProp<RootStackParamList, 'CreateExploreProduct'>>();
  return (
    <ExploreComposeScreen
      kind="product"
      itemId={route.params?.itemId}
      publisherProfileId={route.params?.publisherProfileId}
      publisherProfileType={route.params?.publisherProfileType}
      shopProviderId={route.params?.shopProviderId}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingBottom: 0 },
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scroll: { flex: 1 },
  form: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    padding: 20,
    gap: 20,
    paddingBottom: 32,
  },
  section: { gap: 18, padding: 16, borderRadius: 20 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sectionIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  helper: { fontSize: 13, lineHeight: 19 },
  flex: { flex: 1, minWidth: 0 },
  field: { gap: 8 },
  fullWidth: { flexBasis: '100%', minWidth: 0 },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'flex-start',
  },
  priceField: { flex: 1, minWidth: 160 },
  mediaPlaceholder: {
    minHeight: 164,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 10,
  },
  productPreview: { width: '100%', height: 210, borderRadius: 16 },
  mediaActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  mediaAction: { flex: 1, minWidth: 140 },
  mediaButton: { paddingHorizontal: 12 },
  inlineNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  input: {
    minHeight: 52,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  actions: { gap: 10, marginTop: 8 },
  actionRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  preview: { width: '100%', height: 180, borderRadius: 12 },
});
