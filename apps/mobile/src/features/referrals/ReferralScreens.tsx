import { track } from '@/shared/analytics';
import { ScrollView } from '@/shared/components/ScrollToTop';
import React, { useCallback, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  BookOpen,
  CalendarCheck,
  ChevronRight,
  Coins,
  Copy,
  Gift,
  Mail,
  Send,
  Sparkles,
  Trophy,
  UserRoundPlus,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { SettingsStackParamList } from '@/shared/navigation/types';
import { glassTokens } from '@/shared/theme/glassTokens';
import {
  recordReferralShare,
  useReferralOffer,
  useRewards,
  type CreditHistory,
  type ReferralActivity,
  type ReferralOffer,
} from './api';
import { formatCredits } from './referralCode';
import { useReferralColors } from './referralColors';
import { InviteFriendsSheet } from './InviteFriendsSheet';

function dateLabel(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

function ScreenContent({
  children,
  refresh,
}: React.PropsWithChildren<{ refresh?: () => Promise<unknown> }>) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.background }}
      refreshControl={
        refresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void refresh().finally(() => setRefreshing(false));
            }}
          />
        ) : undefined
      }
      contentContainerStyle={[
        styles.content,
        { paddingBottom: insets.bottom + 24 },
      ]}
    >
      {children}
    </ScrollView>
  );
}

function SectionTitle({ children }: React.PropsWithChildren) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[theme.typography.title, { color: theme.colors.textPrimary }]}
    >
      {children}
    </Text>
  );
}

function Body({ children }: React.PropsWithChildren) {
  const theme = useTheme();
  return (
    <Text
      style={[theme.typography.body, { color: theme.colors.textSecondary }]}
    >
      {children}
    </Text>
  );
}

function ReferralAction({
  Icon,
  label,
  onPress,
  expanded,
}: {
  Icon: LucideIcon;
  label: string;
  onPress: () => void;
  expanded?: boolean;
}) {
  const colors = useReferralColors();
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { opacity: pressed ? 0.68 : 1 },
      ]}
    >
      <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
      <Icon accessible={false} size={24} color={colors.periwinkleText} />
      <Text
        style={[
          theme.typography.bodyBold,
          styles.fill,
          { color: colors.periwinkleText },
        ]}
      >
        {label}
      </Text>
      <ChevronRight
        accessible={false}
        size={20}
        color={colors.periwinkleText}
        style={expanded ? styles.chevronDown : undefined}
      />
    </Pressable>
  );
}

function OfferArt() {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.offerArt}
    >
      <Sparkles
        size={25}
        color="#FFE088"
        style={styles.sparkles}
        strokeWidth={2.5}
      />
      <View style={styles.envelope}>
        <Mail size={53} color="#CAD4FF" fill="#F8FAFF" strokeWidth={1.3} />
      </View>
      <View style={styles.gift}>
        <Gift size={43} color="#7C4500" fill="#FFD264" strokeWidth={1.5} />
      </View>
    </View>
  );
}

export function ReferEarnScreen({
  navigation,
  route,
}: NativeStackScreenProps<SettingsStackParamList, 'ReferEarn'>) {
  const theme = useTheme();
  const colors = useReferralColors();
  const { width, fontScale } = useWindowDimensions();
  const { user } = useAuth();
  const userId = user?.id;
  const { data, refetch, isPending, isError } = useReferralOffer(userId);
  const [inviteOpen, setInviteOpen] = useState(
    route.params?.openInvite === true,
  );
  const [showTerms, setShowTerms] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState('');
  useFocusEffect(
    useCallback(() => {
      if (userId && userId !== 'temporary-guest') void refetch();
    }, [refetch, userId]),
  );
  const offer = data?.offer;
  const invite =
    data?.enabled && offer && data.code && data.inviteUrl
      ? { code: data.code, url: data.inviteUrl, offer }
      : null;
  const steps = [
    {
      Icon: Send,
      title: 'Share your invite',
      background: colors.blueTile,
      color: colors.blueText,
    },
    {
      Icon: UserRoundPlus,
      title: 'Friend signs up',
      background: colors.green,
      color: colors.greenText,
    },
    {
      Icon: CalendarCheck,
      title: 'They complete a booking',
      background: colors.amber,
      color: colors.amberText,
    },
  ];
  const stackOffer = width < 360 || fontScale > 1.3;

  function copyCode() {
    if (!invite) return;
    try {
      Clipboard.setString(invite.code);
      recordReferralShare('copy_code');
      track('referral_share', { channel: 'copy_code' });
      setCopyFeedback('Referral code copied.');
      if (Platform.OS === 'ios')
        AccessibilityInfo.announceForAccessibility('Referral code copied.');
    } catch {
      setCopyFeedback(
        'Could not copy the code. You can select and copy it manually.',
      );
    }
  }

  if (!userId || userId === 'temporary-guest') {
    return (
      <ScreenContent>
        <Body>Sign in to get your referral link.</Body>
      </ScreenContent>
    );
  }

  return (
    <ScreenContent refresh={refetch}>
      {isPending ? (
        <ActivityIndicator
          accessibilityLabel="Loading referral offer"
          color={theme.colors.primary}
        />
      ) : null}
      {isError && !offer ? (
        <>
          <Body>Could not load the referral offer.</Body>
          <ReferralAction
            Icon={Gift}
            label="Try again"
            onPress={() => void refetch()}
          />
        </>
      ) : null}
      {data && (!data.enabled || !offer) ? (
        <>
          <SectionTitle>Referrals are currently paused</SectionTitle>
          <Body>
            You can still see progress on referrals you’ve already made.
          </Body>
        </>
      ) : null}
      {data?.enabled && offer ? (
        <>
          <View
            style={[
              styles.offer,
              stackOffer && styles.offerStack,
            ]}
          >
            <GlassBackdrop variant="selected" radius={glassTokens.radius.card} />
            <View style={[styles.offerText, !stackOffer && styles.fill]}>
              <Text
                accessibilityRole="header"
                style={[
                  theme.typography.display,
                  styles.headline,
                  { color: colors.white },
                ]}
              >
                Give {formatCredits(offer.newUserRewardPaise)}.{'\n'}Get{' '}
                {formatCredits(offer.referrerRewardPaise)}.
              </Text>
              <Text
                style={[theme.typography.body, { color: colors.offerCopy }]}
              >
                You both earn Knock Credits after your friend completes their
                first eligible paid booking.
              </Text>
            </View>
            <OfferArt />
          </View>
          {invite ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Invite friends"
                onPress={() => setInviteOpen(true)}
                style={({ pressed }) => [
                  styles.primary,
                  { opacity: pressed ? 0.75 : 1 },
                ]}
              >
                <GlassBackdrop variant="selected" radius={glassTokens.radius.control} />
                <Text
                  style={[
                    theme.typography.section,
                    styles.center,
                    { color: colors.white },
                  ]}
                >
                  Invite friends
                </Text>
              </Pressable>
              <View style={styles.codeCard}>
                <GlassBackdrop variant="floating" radius={glassTokens.radius.card} />
                <View style={styles.fill}>
                  <Text
                    style={[
                      theme.typography.body,
                      { color: colors.periwinkleText },
                    ]}
                  >
                    Your referral code
                  </Text>
                  <Text
                    selectable
                    style={[
                      theme.typography.title,
                      { color: colors.periwinkleText },
                    ]}
                  >
                    {invite.code}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Copy referral code"
                  onPress={copyCode}
                  style={({ pressed }) => [
                    styles.copy,
                    { opacity: pressed ? 0.55 : 1 },
                  ]}
                >
                  <GlassBackdrop variant="floating" radius={glassTokens.radius.pill} />
                  <Copy size={23} color={colors.periwinkleText} />
                </Pressable>
              </View>
              {copyFeedback ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[
                    theme.typography.bodySmall,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {copyFeedback}
                </Text>
              ) : null}
            </>
          ) : (
            <Body>New invites are unavailable right now.</Body>
          )}
          <View style={styles.group}>
            <SectionTitle>How it works</SectionTitle>
            {steps.map(({ Icon, title, background, color }) => (
              <View key={title} style={styles.step}>
                <View
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[styles.stepIcon, { backgroundColor: background }]}
                >
                  <Icon size={22} color={color} strokeWidth={2.2} />
                </View>
                <Text
                  style={[
                    theme.typography.bodyBold,
                    styles.fill,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {title}
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
      <ReferralAction
        Icon={Trophy}
        label="Track referrals"
        onPress={() => navigation.navigate('MyRewards')}
      />
      {offer ? (
        <>
          <ReferralAction
            Icon={BookOpen}
            label="Offer terms"
            expanded={showTerms}
            onPress={() => setShowTerms(value => !value)}
          />
          {showTerms ? <OfferTerms offer={offer} /> : null}
        </>
      ) : null}
      {invite && inviteOpen ? (
        <InviteFriendsSheet
          invite={invite}
          onClose={() => setInviteOpen(false)}
        />
      ) : null}
    </ScreenContent>
  );
}

function OfferTerms({ offer }: { offer: ReferralOffer }) {
  const end = dateLabel(offer.endsAt);
  return (
    <View style={styles.disclosure}>
      <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
      <Body>
        The friend must be new to Knock, verify their phone number and complete
        an eligible paid service booking within {offer.qualificationDays} days
        of signup. Each new account can use one invite. You can’t refer
        yourself.
      </Body>
      {offer.minimumPaidPaise > 0 ? (
        <Body>
          The minimum paid amount is {formatCredits(offer.minimumPaidPaise)}.
        </Body>
      ) : null}
      {offer.eligibleCategoryIds.length ? (
        <Body>
          Only selected service categories qualify. Check eligibility at
          checkout.
        </Body>
      ) : null}
      <Body>
        Credits are issued after completion
        {offer.refundHoldHours
          ? ` and a ${offer.refundHoldHours}-hour refund hold`
          : ''}
        . Credits expire {offer.creditExpiryDays} days after issue.
      </Body>
      {end ? (
        <Body>New claims close {end}. Campaign limits apply.</Body>
      ) : (
        <Body>Campaign limits apply.</Body>
      )}
    </View>
  );
}

const statusLabels: Record<ReferralActivity['status'], string> = {
  waiting_for_booking: 'Waiting for booking',
  processing: 'Reward processing',
  rewarded: 'Rewarded',
  expired: 'Expired',
  ineligible: 'Ineligible',
};

function ActivityRow({ item }: { item: ReferralActivity }) {
  const theme = useTheme();
  const colors = useReferralColors();
  const waiting = item.status === 'waiting_for_booking';
  const pending = waiting || item.status === 'processing';
  const earned = item.status === 'rewarded';
  const tint = pending
    ? colors.amber
    : earned
    ? colors.green
    : theme.colors.surface;
  const ink = pending
    ? colors.amberText
    : earned
    ? colors.greenText
    : theme.colors.textSecondary;
  const date = waiting
    ? dateLabel(item.qualifiesBy)
    : dateLabel(item.availableAt);
  return (
    <View
      style={[
        styles.activityRow,
        { borderBottomColor: theme.colors.borderSoft },
      ]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.stepIcon,
          { backgroundColor: earned ? colors.green : colors.periwinkle },
        ]}
      >
        <Users
          size={22}
          color={earned ? colors.greenText : colors.periwinkleText}
        />
      </View>
      <View style={styles.fill}>
        <Text
          style={[
            theme.typography.bodyBold,
            { color: theme.colors.textPrimary },
          ]}
        >
          {item.role === 'new_user' ? 'Your signup reward' : 'Friend referral'}
        </Text>
        <Text
          style={[theme.typography.body, { color: theme.colors.textSecondary }]}
        >
          {formatCredits(item.amountPaise)}
        </Text>
        {date && pending ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {waiting ? 'Booking deadline' : 'Available from'} {date}
          </Text>
        ) : null}
        <Text
          style={[
            theme.typography.bodySmall,
            styles.status,
            { backgroundColor: tint, color: ink },
          ]}
        >
          {statusLabels[item.status]}
        </Text>
      </View>
    </View>
  );
}

const historyLabels: Record<CreditHistory['kind'], string> = {
  grant: 'Referral credit',
  redemption: 'Used at checkout',
  expiration: 'Credits expired',
  adjustment: 'Credit adjustment',
  restoration: 'Credits restored',
};

const creditStatusLabels: Record<CreditHistory['status'], string> = {
  available: 'Available',
  reserved: 'Reserved for booking',
  used: 'Used',
  expired: 'Expired',
  adjusted: 'Adjusted',
};

function CreditRow({ item }: { item: CreditHistory }) {
  const theme = useTheme();
  const expiry = dateLabel(item.expiresAt);
  const created = dateLabel(item.createdAt);
  return (
    <View
      style={[
        styles.historyRow,
        { borderBottomColor: theme.colors.borderSoft },
      ]}
    >
      <Text
        style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}
      >
        {historyLabels[item.kind]} · {formatCredits(item.amountPaise)}
      </Text>
      <Text
        style={[
          theme.typography.bodySmall,
          { color: theme.colors.textSecondary },
        ]}
      >
        {creditStatusLabels[item.status]}
        {created ? ` · ${created}` : ''}
      </Text>
      {item.status === 'available' ? (
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          {formatCredits(item.remainingPaise)} remaining
          {expiry ? ` · Expires ${expiry}` : ''}
        </Text>
      ) : expiry ? (
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          Credit expiry {expiry}
        </Text>
      ) : null}
    </View>
  );
}

export function MyRewardsScreen() {
  const theme = useTheme();
  const colors = useReferralColors();
  const { width, fontScale } = useWindowDimensions();
  const { user } = useAuth();
  const { data, refetch, isPending, isError } = useRewards(user?.id);
  const [showHelp, setShowHelp] = useState(false);
  const stackBalance = width < 385 || fontScale > 1.2;
  const userId = user?.id;
  useFocusEffect(
    useCallback(() => {
      if (userId && userId !== 'temporary-guest') void refetch();
    }, [refetch, userId]),
  );

  if (!userId || userId === 'temporary-guest') {
    return (
      <ScreenContent>
        <Body>Sign in to see your Knock Credits.</Body>
      </ScreenContent>
    );
  }

  return (
    <ScreenContent refresh={refetch}>
      {isPending ? (
        <ActivityIndicator
          accessibilityLabel="Loading rewards"
          color={theme.colors.primary}
        />
      ) : null}
      {isError ? (
        <>
          <Body>Could not refresh your rewards.</Body>
          <ReferralAction
            Icon={Coins}
            label="Try again"
            onPress={() => void refetch()}
          />
        </>
      ) : null}
      {data ? (
        <>
          <View style={styles.balance}>
            <GlassBackdrop variant="floating" radius={glassTokens.radius.card} />
            <View
              style={[styles.balanceMain, stackBalance && styles.balanceStack]}
            >
              <Coins
                accessible={false}
                size={42}
                color="#8A4A00"
                fill="#FFD264"
                strokeWidth={1.6}
              />
              <View style={styles.fill}>
                <Text
                  style={[
                    theme.typography.bodyBold,
                    { color: colors.periwinkleText },
                  ]}
                >
                  Knock Credits
                </Text>
                <Text
                  style={[
                    theme.typography.display,
                    { color: colors.periwinkleText },
                  ]}
                >
                  {formatCredits(data.availablePaise)}
                </Text>
                <Text
                  style={[
                    theme.typography.section,
                    { color: colors.periwinkleText },
                  ]}
                >
                  Available credits
                </Text>
              </View>
              {!stackBalance ? (
                <PendingBalance amountPaise={data.pendingPaise} />
              ) : null}
            </View>
            {stackBalance ? (
              <PendingBalance amountPaise={data.pendingPaise} />
            ) : null}
          </View>
          <View style={styles.group}>
            <SectionTitle>Referral activity</SectionTitle>
            {data.activity.length ? (
              <View style={styles.historyCard}>
                <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
                {data.activity.map(item => <ActivityRow item={item} key={item.id} />)}
              </View>
            ) : (
              <Body>
                Referrals appear here after a friend verifies their phone number
                with your invite.
              </Body>
            )}
          </View>
          <View style={styles.group}>
            <SectionTitle>Credit history</SectionTitle>
            {data.history.length ? (
              <View style={styles.historyCard}>
                <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
                {data.history.map(item => <CreditRow item={item} key={item.id} />)}
              </View>
            ) : (
              <Body>
                Issued credits and checkout redemptions will appear here.
              </Body>
            )}
          </View>
        </>
      ) : null}
      <ReferralAction
        Icon={BookOpen}
        label="How to use credits"
        expanded={showHelp}
        onPress={() => setShowHelp(value => !value)}
      />
      {showHelp ? (
        <View style={styles.disclosure}>
          <GlassBackdrop variant="dense" radius={glassTokens.radius.card} />
          <Body>
            Turn on Use Knock Credits at checkout for an eligible service
            booking. You’ll see the discount and final amount before confirming.
          </Body>
          <Body>
            Credit history shows the expiry date for each credit. Pending
            credits can be used once they become available.
          </Body>
        </View>
      ) : null}
    </ScreenContent>
  );
}

function PendingBalance({ amountPaise }: { amountPaise: number }) {
  const theme = useTheme();
  const colors = useReferralColors();
  return (
    <View style={[styles.pendingBalance, { backgroundColor: colors.amber }]}>
      <Text style={[theme.typography.section, { color: colors.amberText }]}>
        {formatCredits(amountPaise)}
      </Text>
      <Text style={[theme.typography.bodySmall, { color: colors.amberText }]}>
        Pending credits
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 660,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 16,
  },
  group: { gap: 8 },
  fill: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  offer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    gap: 8,
  },
  offerStack: { flexDirection: 'column-reverse', alignItems: 'stretch' },
  offerText: { gap: 8 },
  headline: { fontWeight: '800' },
  offerArt: { height: 90, width: 74, alignSelf: 'flex-end' },
  sparkles: { position: 'absolute', top: 0, right: 9 },
  envelope: {
    position: 'absolute',
    top: 18,
    left: 0,
    transform: [{ rotate: '-13deg' }],
  },
  gift: {
    position: 'absolute',
    bottom: 1,
    right: 0,
    transform: [{ rotate: '7deg' }],
  },
  primary: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  codeCard: {
    minHeight: 62,
    padding: 12,
    paddingLeft: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  copy: {
    width: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  stepIcon: {
    height: 42,
    width: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: {
    minHeight: 54,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  chevronDown: { transform: [{ rotate: '90deg' }] },
  disclosure: { gap: 8, padding: 14 },
  balance: { padding: 16, gap: 12 },
  historyCard: { paddingHorizontal: 14, paddingBottom: 4 },
  balanceMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  balanceStack: { alignItems: 'flex-start' },
  pendingBalance: { borderRadius: 12, padding: 10, gap: 2, flexShrink: 1 },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  historyRow: {
    gap: 4,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  status: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontWeight: '700',
  },
});
