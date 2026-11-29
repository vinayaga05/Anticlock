import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import Video from 'react-native-video';
import { createVideoUploadFile, pickClipVideo, type PickedClipVideo } from '@/features/reels/media/clipMediaPicker';
import { uploadContentMedia } from '@/shared/api/publishingHooks';
import { useMyProductsQuery } from '@/shared/api/shopHooks';
import { Button } from '@/shared/components/Button';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useInfluencerMediaOwner } from './ProfileSettings';
import { CommissionHistory, FunnelPanel, LeadHistory } from './InfluencerDashboard';
import { copyPromotionLink } from './PublicInfluencerScreens';
import {
  type Collaboration,
  type InfluencerRole,
  type Offer,
  useCampaignMessages,
  useCollaborations,
  useInfluencerAction,
  useOffers,
  useSellerDashboard,
} from './api';
import { Copy, dateLabel, Disclosure, errorMessage, Field, influencerStyles, money, Notice, Page, QueryState, readableStatus, Section } from './ui';

const encode = encodeURIComponent;

function OfferTerms({ offer }: { offer: Offer }) {
  return (
    <>
      <Copy strong>{offer.sellerName} · {offer.commissionBps / 100}% commission</Copy>
      <Copy>{dateLabel(offer.startsAt)} to {dateLabel(offer.endsAt)} · {readableStatus(offer.status)}</Copy>
      <Copy>Funded by the {offer.terms.fundedBy}. {offer.terms.calculation} Payable after {offer.terms.payableAfter.charAt(0).toLowerCase() + offer.terms.payableAfter.slice(1)}</Copy>
      {offer.requirements ? <Copy>{offer.requirements}</Copy> : null}
    </>
  );
}

function CollaborationRows({ rows, role, businessId }: { rows: Collaboration[]; role: InfluencerRole; businessId?: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  if (!rows.length) return <Copy>No collaborations yet.</Copy>;
  return rows.map(row => (
    <View key={row.id}>
      <Button title={role === 'seller' ? `${row.profile.displayName} · ${row.offer.productTitle}` : row.offer.productTitle}
        variant="secondary" onPress={() => navigation.navigate('InfluencerCollaboration', { collaborationId: row.id, businessId })} />
      <Copy>{readableStatus(row.promotion?.status ?? row.status)}</Copy>
      {row.dispute ? <Copy>Dispute · {row.dispute.outcome ? 'Resolved' : 'Open'}</Copy> : null}
    </View>
  ));
}

export function InfluencerKnockTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const offers = useOffers('influencer');
  const collaborations = useCollaborations('influencer');
  const offerIds = new Set(collaborations.data?.map(row => row.offer.id));
  const availableOffers = (offers.data ?? []).filter(offer => !offerIds.has(offer.id));

  return (
    <Page>
      <Section title="Campaign inbox">
        <QueryState loading={collaborations.isLoading} error={collaborations.error} reload={() => collaborations.refetch()} />
        {collaborations.data ? <CollaborationRows rows={collaborations.data} role="influencer" /> : null}
      </Section>
      <Section title="Products to promote">
        <QueryState loading={offers.isLoading} error={offers.error} reload={() => offers.refetch()} />
        {offers.data && !availableOffers.length ? <Copy>No new offers currently available.</Copy> : null}
        {availableOffers.map(offer => (
          <View key={offer.id}>
            <Button title={offer.productTitle} variant="secondary" onPress={() => navigation.navigate('InfluencerOffer', { offerId: offer.id })} />
            <Copy>{offer.sellerName} · {offer.commissionBps / 100}% commission</Copy>
          </View>
        ))}
      </Section>
      <Button title="Approval and payout notifications" variant="secondary"
        onPress={() => navigation.navigate('Main', { screen: 'Knock', params: { initialTab: 'notifications' } })} />
    </Page>
  );
}

export function InfluencerOfferScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'InfluencerOffer'>) {
  const query = useOffers('influencer');
  const offer = query.data?.find(row => row.id === route.params.offerId);
  const action = useInfluencerAction();
  const [notice, setNotice] = useState<string>();

  async function apply() {
    if (!offer) return;
    try {
      await action.mutateAsync({ path: `/offers/${encode(offer.id)}/apply` });
      navigation.goBack();
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} />
      {offer ? (
        <Section title={offer.productTitle}>
          <OfferTerms offer={offer} />
          {notice ? <Notice message={notice} /> : null}
          <Button title="View product in Shop" variant="secondary" onPress={() => navigation.navigate('ProductDetail', { productId: offer.productId })} />
          <Button title="Apply for collaboration" loading={action.isPending} onPress={() => apply()} />
        </Section>
      ) : query.data ? <Copy>This offer is no longer available.</Copy> : null}
    </Page>
  );
}

export function InfluencerCollaborationScreen({ route }: NativeStackScreenProps<RootStackParamList, 'InfluencerCollaboration'>) {
  const { collaborationId, businessId } = route.params;
  const role = businessId ? 'seller' : 'influencer';
  const query = useCollaborations(role, businessId);
  const row = query.data?.find(item => item.id === collaborationId);

  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} />
      {row ? <CollaborationBody key={row.id} row={row} role={role} businessId={businessId} />
        : query.data ? <Copy>This collaboration is unavailable.</Copy> : null}
    </Page>
  );
}

function CollaborationBody({ row, role, businessId }: { row: Collaboration; role: InfluencerRole; businessId?: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const focused = useIsFocused();
  const action = useInfluencerAction();
  const [reason, setReason] = useState('');
  const [dispute, setDispute] = useState('');
  const [notice, setNotice] = useState<string>();
  const promotion = row.promotion;
  const seller = role === 'seller';
  const collabPath = `/collaborations/${encode(row.id)}`;
  const promotionPath = promotion ? `/promotions/${encode(promotion.id)}` : undefined;

  async function update(path: string, status: string, description?: string) {
    setNotice(undefined);
    try {
      await action.mutateAsync({ path, method: 'PATCH', data: {
        action: status, reason: description?.trim(), ...(path === collabPath ? { role } : {}),
      } });
      setReason('');
    } catch (error) { setNotice(errorMessage(error)); }
  }

  async function raiseDispute() {
    setNotice(undefined);
    try {
      await action.mutateAsync({ path: `${collabPath}/disputes`, data: { reason: dispute.trim(), role } });
      setDispute('');
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <>
      <Section title={row.offer.productTitle}>
        <OfferTerms offer={row.offer} />
        <Copy strong>{readableStatus(row.status)}</Copy>
        {row.reason ? <Copy>{row.reason}</Copy> : null}
        {row.outcome ? <Copy>Outcome · {readableStatus(row.outcome)}</Copy> : null}
        {seller ? (
          <Button title={`View @${row.profile.username}`} variant="secondary"
            onPress={() => navigation.navigate('InfluencerPublic', { username: row.profile.username })} />
        ) : null}
        {seller && row.status === 'applied' ? (
          <>
            <Button title="Approve collaboration" loading={action.isPending} onPress={() => update(collabPath, 'approve')} />
            <Button title="Decline application" variant="secondary" disabled={action.isPending} onPress={() => update(collabPath, 'decline')} />
          </>
        ) : null}
        {!seller && row.status === 'invited' ? (
          <>
            <Button title="Accept invitation" loading={action.isPending} onPress={() => update(collabPath, 'accept')} />
            <Button title="Decline invitation" variant="secondary" disabled={action.isPending} onPress={() => update(collabPath, 'decline')} />
          </>
        ) : null}
      </Section>
      {promotion ? (
        <Section title="Promotion preview">
          <Disclosure detail={promotion.disclosure} />
          {promotion.videoUrl ? <Video source={{ uri: promotion.videoUrl }} style={influencerStyles.media} controls paused={!focused} /> : null}
          <Copy>{promotion.caption}</Copy>
          <Button title="Shop" icon="shopping-bag" disabled />
          <Copy>Shop opens {row.offer.productTitle}.</Copy>
          <Copy strong>{promotion.clipStatus === 'pending_review' ? 'Awaiting Knock moderation' : readableStatus(promotion.status)}</Copy>
          {promotion.reason ? <Copy>{promotion.reason}</Copy> : null}
          {seller && promotion.status === 'submitted' && promotionPath ? (
            <>
              <Button title="Approve video" loading={action.isPending} onPress={() => update(promotionPath, 'approve')} />
              <Field label="Reason for requested changes" value={reason} onChangeText={setReason} multiline maxLength={500} />
              <Button title="Request changes" variant="secondary" disabled={!reason.trim() || action.isPending}
                onPress={() => update(promotionPath, 'request_changes', reason)} />
            </>
          ) : null}
          {!seller && promotion.status === 'draft' && promotionPath ? (
            <Button title="Submit for seller review" loading={action.isPending} onPress={() => update(promotionPath, 'submit')} />
          ) : null}
          {!seller && promotion.status === 'approved' && promotionPath ? (
            <Button title="Publish promotion" loading={action.isPending} onPress={() => update(promotionPath, 'publish')} />
          ) : null}
          {promotion.status === 'published' && promotion.clipStatus === 'published' ? (
            <>
              <Button title="Watch published promotion" variant="secondary"
                onPress={() => navigation.navigate('InfluencerPromotion', { promotionId: promotion.id, browseVideo: true })} />
              {!seller && promotion.shareUrl ? (
                <Button title="Copy promotion link" icon="share" onPress={() => copyPromotionLink(promotion.id, promotion.shareUrl)} />
              ) : null}
            </>
          ) : null}
        </Section>
      ) : null}
      {!seller && row.status === 'approved' && (!promotion || ['draft', 'changes_requested'].includes(promotion.status)) ? (
        <PromotionEditor key={`${row.id}:${promotion?.id ?? ''}`} row={row} />
      ) : null}
      <CampaignMessages id={row.id} role={role} businessId={businessId} />
      {row.canReview ? <ReviewForm collaborationId={row.id} /> : null}
      {row.review ? <Section title="Verified seller review"><Copy>{row.review.rating} out of 5</Copy>{row.review.body ? <Copy>{row.review.body}</Copy> : null}</Section> : null}
      <Section title="Dispute">
        {row.dispute ? (
          <>
            <Copy>{row.dispute.outcome ? 'Resolved' : 'Open'} · {row.dispute.reason}</Copy>
            {row.dispute.resolution ? <Copy>{row.dispute.resolution}</Copy> : null}
          </>
        ) : (
          <>
            <Field label="Dispute reason" value={dispute} onChangeText={setDispute} multiline maxLength={500} />
            <Button title="Raise dispute" variant="secondary" disabled={!dispute.trim() || action.isPending} onPress={() => raiseDispute()} />
          </>
        )}
      </Section>
      {notice ? <Notice message={notice} /> : null}
    </>
  );
}

function PromotionEditor({ row }: { row: Collaboration }) {
  const owner = useInfluencerMediaOwner();
  const focused = useIsFocused();
  const action = useInfluencerAction();
  const [video, setVideo] = useState<PickedClipVideo | null>(null);
  const [caption, setCaption] = useState(row.promotion?.caption ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const processing = useRef(false);
  const uploadedVideo = useRef<{ video: PickedClipVideo; id: string } | undefined>(undefined);
  const videoPreview = video?.localUri;

  async function choose() {
    try {
      const selection = await pickClipVideo();
      if (selection) setVideo(selection);
    } catch (error) { setNotice(errorMessage(error)); }
  }

  async function save() {
    if (!owner || processing.current) return;
    processing.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      if (video && uploadedVideo.current?.video !== video) {
        const id = await uploadContentMedia(owner, await createVideoUploadFile(video), 'public');
        uploadedVideo.current = { video, id };
      }
      const mediaId = video ? uploadedVideo.current?.id : row.promotion?.mediaId;
      if (!mediaId) return;
      await action.mutateAsync({
        path: `/collaborations/${encode(row.id)}/promotion`, method: 'PUT',
        data: { mediaId, caption: caption.trim() },
      });
      setVideo(null);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }

  return (
    <Section title={row.promotion ? 'Revise promotion video' : 'Create promotion video'}>
      <Copy strong>{row.offer.productTitle}</Copy>
      <Button title={video || row.promotion ? 'Change video' : 'Choose video'} variant="secondary" icon="clapperboard"
        disabled={busy} onPress={() => choose()} />
      {videoPreview ? <Video source={{ uri: videoPreview }} style={influencerStyles.media} controls paused={!focused || busy} /> : null}
      <Field label="Caption" value={caption} onChangeText={setCaption} multiline maxLength={2000} editable={!busy} />
      <Disclosure />
      <Button title="Shop preview" icon="shopping-bag" disabled />
      {notice ? <Notice message={notice} /> : null}
      <Button title="Save promotion draft" loading={busy} disabled={!caption.trim() || (!video && !row.promotion?.mediaId)}
        onPress={() => save()} />
    </Section>
  );
}

function CampaignMessages({ id, role, businessId }: { id: string; role: InfluencerRole; businessId?: string }) {
  const query = useCampaignMessages(id, role, businessId);
  const action = useInfluencerAction();
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState<string>();

  async function send() {
    setNotice(undefined);
    try {
      await action.mutateAsync({ path: `/collaborations/${encode(id)}/messages`, data: { role, businessId, message: message.trim() } });
      setMessage('');
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <Section title="Campaign messages">
      <QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} />
      {query.data?.length === 0 ? <Copy>No messages yet.</Copy> : null}
      {query.data?.map(row => (
        <View key={row.id}>
          <Copy strong>{row.senderRole === role ? 'You' : readableStatus(row.senderRole)} · {dateLabel(row.createdAt)}</Copy>
          <Copy>{row.message}</Copy>
        </View>
      ))}
      <Field label="Message" value={message} onChangeText={setMessage} multiline maxLength={1500} editable={!action.isPending} />
      {notice ? <Notice message={notice} /> : null}
      <Button title="Send message" loading={action.isPending} disabled={!message.trim()} onPress={() => send()} />
    </Section>
  );
}

const ratingFields = [
  ['rating', 'Overall rating'],
  ['communication', 'Communication'],
  ['contentQuality', 'Content quality'],
  ['reliability', 'Reliability'],
] as const;
type Ratings = Record<(typeof ratingFields)[number][0], number>;

function ReviewForm({ collaborationId }: { collaborationId: string }) {
  const action = useInfluencerAction();
  const [ratings, setRatings] = useState<Partial<Ratings>>({});
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState<string>();

  async function post() {
    setNotice(undefined);
    try {
      await action.mutateAsync({
        path: `/collaborations/${encode(collaborationId)}/reviews`,
        data: { ...ratings, body: body.trim() || undefined },
      });
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <Section title="Leave a verified review">
      {ratingFields.map(([key, label]) => (
        <View key={key}>
          <Copy strong>{label}</Copy>
          <View style={influencerStyles.row}>
            {[1, 2, 3, 4, 5].map(star => (
              <Button key={star} title={String(star)} accessibilityLabel={`${label}, ${star} out of 5`}
                variant={ratings[key] === star ? 'primary' : 'secondary'}
                onPress={() => setRatings({ ...ratings, [key]: star })} />
            ))}
          </View>
        </View>
      ))}
      <Field label="Review (optional)" value={body} onChangeText={setBody} multiline maxLength={500} />
      {notice ? <Notice message={notice} /> : null}
      <Button title="Submit review" loading={action.isPending} disabled={ratingFields.some(([key]) => !ratings[key])} onPress={() => post()} />
    </Section>
  );
}

export function InfluencerSellerScreen({ route }: NativeStackScreenProps<RootStackParamList, 'InfluencerSeller'>) {
  const { businessId } = route.params;
  const offers = useOffers('seller', businessId);
  const collaborations = useCollaborations('seller', businessId);
  const sales = useSellerDashboard(businessId);
  const [creating, setCreating] = useState(false);
  return (
    <Page>
      <Section title="Attributed sales">
        <QueryState loading={sales.isLoading} error={sales.error} reload={() => sales.refetch()} />
      </Section>
      {sales.data ? (
        <Section title="Seller settlement">
          <Copy>Commission cost {money(sales.data.commissionCost)}</Copy>
          <Copy>Commission funded in confirmed settlements {money(sales.data.fundedAmount)}</Copy>
          {typeof sales.data.sellerNetSettled === 'number' ? <Copy>Confirmed seller net {money(sales.data.sellerNetSettled)}</Copy> : null}
          {typeof sales.data.sellerNetPending === 'number' ? <Copy>Pending seller settlement {money(sales.data.sellerNetPending)}</Copy> : null}
          <Button title="Refresh settlement" variant="ghost" loading={sales.isFetching} onPress={() => sales.refetch()} />
        </Section>
      ) : null}
      {sales.data ? <FunnelPanel funnel={sales.data.funnel} /> : null}
      <Section title="Campaign offers">
        <Button title={creating ? 'Close offer form' : 'Create offer'} onPress={() => setCreating(!creating)} />
        <QueryState loading={offers.isLoading} error={offers.error} reload={() => offers.refetch()} />
        {offers.data?.length === 0 ? <Copy>No offers yet.</Copy> : null}
      </Section>
      {creating ? <OfferEditor businessId={businessId} onSaved={() => setCreating(false)} /> : null}
      {offers.data?.map(offer => <SellerOffer key={offer.id} offer={offer} />)}
      <Section title="Collaborations">
        <QueryState loading={collaborations.isLoading} error={collaborations.error} reload={() => collaborations.refetch()} />
        {collaborations.data ? <CollaborationRows rows={collaborations.data} role="seller" businessId={businessId} /> : null}
      </Section>
      {sales.data ? <CommissionHistory commissions={sales.data.commissions} showSettlement /> : null}
      {sales.data ? <LeadHistory leads={sales.data.leadCheckouts ?? []} /> : null}
    </Page>
  );
}

function SellerOffer({ offer }: { offer: Offer }) {
  const action = useInfluencerAction();
  const [username, setUsername] = useState('');
  const [notice, setNotice] = useState<string>();
  const paused = offer.status === 'paused';
  const current = new Date(offer.endsAt).getTime() > Date.now();

  async function update(kind: 'invite' | 'state') {
    setNotice(undefined);
    try {
      await action.mutateAsync({
        path: `/offers/${encode(offer.id)}/${kind}`,
        method: kind === 'state' ? 'PATCH' : 'POST',
        data: kind === 'state' ? { action: paused ? 'resume' : 'pause' } :
          { username: username.trim().replace(/^@/, '').toLowerCase() },
      });
      if (kind === 'invite') setUsername('');
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <Section title={offer.productTitle}>
      <OfferTerms offer={offer} />
      {offer.reason ? <Copy>{offer.reason}</Copy> : null}
      {notice ? <Notice message={notice} /> : null}
      {current && !offer.moderationPaused ? <Button title={paused ? 'Resume offer' : 'Pause offer'} variant="secondary" disabled={action.isPending} onPress={() => update('state')} /> : null}
      {current && !paused ? (
        <>
          <Field label="Invite by Influencer username" placeholder="@username" value={username} onChangeText={setUsername}
            autoCapitalize="none" autoCorrect={false} />
          <Button title="Send invitation" disabled={!username.trim()} loading={action.isPending} onPress={() => update('invite')} />
        </>
      ) : null}
    </Section>
  );
}

function OfferEditor({ businessId, onSaved }: { businessId: string; onSaved: () => void }) {
  const products = useMyProductsQuery();
  const action = useInfluencerAction();
  const options = products.data?.products.filter(product => product.publisherProfileId === businessId &&
    product.status === 'published' && product.reviewStatus === 'approved' &&
    product.requestedVisibility === 'public') ?? [];
  const [productId, setProductId] = useState<string>();
  const [rate, setRate] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [requirements, setRequirements] = useState('');
  const [notice, setNotice] = useState<string>();

  async function save() {
    setNotice(undefined);
    const percent = Number(rate);
    const startsAt = dateAt(start, '00:00:00');
    const endsAt = dateAt(end, '23:59:59');
    if (!productId || !Number.isFinite(percent) || percent <= 0 || percent > 100 || !startsAt || !endsAt || startsAt >= endsAt || !requirements.trim()) {
      setNotice('Choose a product, enter a valid percentage and campaign dates, and describe the required content.');
      return;
    }
    try {
      await action.mutateAsync({
        path: '/offers', data: { businessId, productId, commissionBps: Math.round(percent * 100), startsAt, endsAt, requirements: requirements.trim() },
      });
      onSaved();
    } catch (error) { setNotice(errorMessage(error)); }
  }

  return (
    <Section title="New seller offer">
      <Copy strong>Eligible Shop product</Copy>
      <QueryState loading={products.isLoading} error={products.error} reload={() => products.refetch()} />
      {products.data && !options.length ? <Copy>Publish and get a Shop listing approved before creating an offer.</Copy> : null}
      {options.map(product => (
        <Button key={product.id} title={product.name} variant={productId === product.id ? 'primary' : 'secondary'} onPress={() => setProductId(product.id)} />
      ))}
      <Field label="Commission rate (%)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" maxLength={6} />
      <Field label="Start date" value={start} onChangeText={setStart} placeholder="YYYY-MM-DD" maxLength={10} />
      <Field label="End date" value={end} onChangeText={setEnd} placeholder="YYYY-MM-DD" maxLength={10} />
      <Field label="Content requirements" value={requirements} onChangeText={setRequirements} multiline maxLength={2000} />
      <Copy>You fund the commission through order settlement. It applies to the discounted item price, excluding tax and shipping. It becomes payable after delivery, the return period and confirmed settlement funding.</Copy>
      {notice ? <Notice message={notice} /> : null}
      <Button title="Create seller offer" loading={action.isPending} disabled={!productId} onPress={() => save()} />
    </Section>
  );
}

function dateAt(value: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T${time}Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return undefined;
  return new Date(`${value}T${time}`).toISOString();
}
