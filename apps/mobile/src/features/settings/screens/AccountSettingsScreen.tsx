import { ScrollView } from '@/shared/components/ScrollToTop';
import { checkNotificationPermission, openNotificationSettings, requestNotificationPermission } from '@/shared/services/notificationService';
import { closeFitnessAccount } from '@/features/fitness/api/fitnessAccount';
import { useQueryClient } from '@tanstack/react-query';
import { healthFeaturesEnabled } from '@/shared/config/releaseFeatures';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import {
  Alert,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { chooseKnockShare } from '@/features/messages/shareToKnock';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { useThemeStore } from '@/shared/store/themeStore';
import { useAuth } from '@/shared/context/AuthProvider';
import { AppIcon } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { palette } from '@/shared/theme/colors';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { useProviderApplicationsQuery } from '@/shared/api/providerHooks';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import {
  useFollowRequestAction,
  useFollowRequestsQuery,
  useProfilePrivacyMutation,
  type ProfilePrivacy,
} from '@/shared/api/profileFollows';
import type { PublishingIdentity } from '@/shared/api/publishingHooks';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import {
  ProfileSwitcherSheet,
  useModalFillHeight,
  identityAvatarUrl,
} from '@/shared/publishing/ProfileSwitcherSheet';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { AssistantPrivacySection } from '@/features/assistant/components/AssistantPrivacySection';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import { isApiEnabled } from '@/shared/api/config';
import { ReferralProfileTiles } from '@/features/referrals/ReferralProfileTiles';
import { useInfluencerApplication } from '@/features/influencers/applicationApi';
import { ActiveProfileCard, type ActiveProfileCardData } from '../components/ActiveProfileCard';
import { BecomeProviderCard } from '../components/BecomeProviderCard';
import {
  SettingsRow,
  SettingsSection,
  TileGrid,
  type Tile,
} from '../components/SettingsPrimitives';
import {
  applicationForProfile,
  applicationStatusChip,
  pendingBusinessApplications,
  profileShareMessage,
} from '../profileHubModel';

const tint = (fg: string, bg: string) => ({ fg, bg });

/**
 * Settings / profile hub (route `AccountSettings`).
 *
 * 1. Active profile card (switcher)   2. Profile actions
 * 3. Business actions (business active) or the provider CTA (personal)
 * 4. Activity shortcuts                5. Account settings
 *
 * Rows only exist for destinations that exist in the app; business rows
 * without a screen yet (services, availability, provider bookings,
 * products, earnings) are intentionally not shown.
 */
export function AccountSettingsScreen() {
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const modalHeight = useModalFillHeight();
  const { user, logout } = useAuth();
  const themeMode = useThemeStore(s => s.mode);
  const setThemeMode = useThemeStore(s => s.setMode);
  const { identities, active, setActive } = useActiveProfile();
  const { data: applications = [] } = useProviderApplicationsQuery();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [profilePrivacyOpen, setProfilePrivacyOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [closingAccount, setClosingAccount] = useState(false);
  const accountClosing = useRef(false);
  const client = useQueryClient();

  const isGuest = !user || user.id === 'temporary-guest';
  const influencerApplicationQuery = useInfluencerApplication();
  const { isEnabled: influencerApplicationEnabled, refetch: refetchInfluencerApplication } = influencerApplicationQuery;
  useFocusEffect(useCallback(() => {
    if (influencerApplicationEnabled) void refetchInfluencerApplication();
  }, [influencerApplicationEnabled, refetchInfluencerApplication]));
  const influencerApplication = influencerApplicationQuery.data?.application;
  const influencerApproved = influencerApplication?.status === 'approved';
  const canSwitchInfluencer = influencerApproved;
  const influencerLabel = canSwitchInfluencer ? 'Influencer' : influencerApplication ? 'Influencer application' : 'Become an Influencer';
  const openLegalPage = (url: string) => {
    void Linking.openURL(url).catch(() => Alert.alert('Could not open page', 'Please try again or contact anticlocksathish@gmail.com.'));
  };
  const closeAccount = () => Alert.alert(
    'Close your Knock account?',
    'This closes your account, signs you out and deletes private Fitness records from earlier versions. Booking, chat and legally required records may be retained. Contact anticlocksathish@gmail.com to request deletion of remaining personal information. Account closure cannot be undone.',
    [
      { text: 'Keep account', style: 'cancel' },
      { text: 'Close account', style: 'destructive', onPress: async () => {
        if (accountClosing.current) return;
        accountClosing.current = true;
        setClosingAccount(true);
        try {
          await closeFitnessAccount(user?.id, { logout, clearPrivateState: () => client.clear() });
        } catch (error) {
          Alert.alert('Could not close account', error instanceof Error ? error.message : 'Please try again.');
        } finally { accountClosing.current = false; setClosingAccount(false); }
      } },
    ],
  );

  const activeType = active ? identityProfileType(active) : 'personal';
  const activeRef = active ? { id: active.id, type: activeType } : null;
  const activeProfileQuery = useContentProfileQuery(activeRef?.type, activeRef?.id);
  const privacyMutation = useProfilePrivacyMutation(activeRef);
  const followRequestsQuery = useFollowRequestsQuery(activeRef);
  const followRequestAction = useFollowRequestAction(activeRef);
  const followRequests = followRequestsQuery.data ?? [];
  const profileIsPrivate = activeProfileQuery.data?.isPrivate === true;
  const profileAllowsMessages = activeProfileQuery.data?.allowMessages !== false;
  const showsInSuggestions = activeProfileQuery.data?.showInFollowSuggestions ?? !profileIsPrivate;
  const canEditPrivacy = Boolean(activeRef && activeProfileQuery.data) && !isGuest && !privacyMutation.isPending;
  const isBusiness = activeType === 'business';

  const card: ActiveProfileCardData = active
    ? {
        id: active.id,
        name: active.name,
        avatarUrl: identityAvatarUrl(active),
        type: activeType,
        verified: Boolean(active.publisher?.verified),
        handle: active.publisher?.handle ?? null,
      }
    : {
        id: user?.id ?? 'me',
        name: user?.displayName ?? '',
        avatarUrl: user?.avatarUrl ?? null,
        type: 'personal',
        verified: false,
      };

  const ownedIds = useMemo(() => new Set(identities.map(item => item.id)), [identities]);
  const pending = useMemo(
    () =>
      pendingBusinessApplications(applications, ownedIds).map(application => ({
        id: application.id,
        name: application.businessName,
        status: applicationStatusChip(application.status)!,
      })),
    [applications, ownedIds],
  );
  const activeApplication = isBusiness
    ? applicationForProfile(applications, active?.id)
    : undefined;
  const activeApplicationChip = activeApplication
    ? applicationStatusChip(activeApplication.status)
    : null;
  const pendingChip =
    pending.find(item => item.status.tone === 'warning')?.status ??
    pending[0]?.status ??
    null;

  const addBusiness = () => navigation.navigate('ProviderApplicationStart');

  const selectProfile = (identity: PublishingIdentity) => setActive(identity);

  const openProfile = () => {
    if (isGuest) navigation.navigate('Profile');
    else navigateToProfile(navigation, { type: card.type, id: card.id });
  };

  const shareProfile = () => {
    chooseKnockShare(navigation, { kind: 'profile', id: card.id, profileType: card.type }, async () => {
      await Share.share({ message: profileShareMessage(card) });
    });
  };

  const saveProfilePrivacy = (settings: Partial<ProfilePrivacy>) => {
    if (!canEditPrivacy) return;
    privacyMutation.mutate(settings, {
      onError: () => Alert.alert('Couldn’t save privacy settings', 'Please try again.'),
    });
  };

  const confirmLogout = () =>
    Alert.alert('Log out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Log out',
        style: 'destructive',
        onPress: () => {
          logout();
        },
      },
    ]);

  const createTiles: Tile[] = [
    { id: 'post', label: 'Post', icon: 'image', tint: tint(palette.skyDeep, palette.skySoft), onPress: () => navigation.navigate('FlashComposer') },
    { id: 'clip', label: 'Clip', icon: 'clapperboard', tint: tint(palette.coralDeep, palette.coralSoft), onPress: () => navigation.navigate('ClipComposer') },
    { id: 'story', label: 'Story', icon: 'circle-plus', tint: tint(palette.lavenderDeep, palette.lavenderSoft), onPress: () => navigation.navigate('StoryCreator') },
    { id: 'businesses', label: 'Businesses', icon: 'store', tint: tint(palette.indigoDeep, palette.indigoSoft), onPress: () => navigation.navigate('ProviderBusinesses') },
  ];

  const activityTiles: Tile[] = [
    { id: 'saved', label: 'Saved', icon: 'bookmark', tint: tint(palette.amberDeep, palette.amberSoft), onPress: () => navigation.navigate('SavedHub') },
    { id: 'bookings', label: 'My Bookings', icon: 'calendar', tint: tint(palette.aquaDeep, palette.aquaSoft), onPress: () => navigation.navigate('MyBookings') },
    { id: 'orders', label: 'Orders', icon: 'package', tint: tint(palette.coralDeep, palette.coralSoft), onPress: () => navigation.navigate('MyOrders') },
    { id: 'trips', label: 'Trips', icon: 'globe', tint: tint(palette.skyDeep, palette.skySoft), onPress: () => navigation.navigate('MyTrips') },
    { id: 'courses', label: 'Courses', icon: 'graduation-cap', tint: tint(palette.indigoDeep, palette.indigoSoft), onPress: () => navigation.navigate('MyLearning') },
    { id: 'requests', label: 'Requests', icon: 'clipboard-list', tint: tint(palette.limeDeep, palette.limeSoft), onPress: () => navigation.navigate('MyServiceRequests') },
    { id: 'messages', label: 'Messages', icon: 'messages', tint: tint(palette.pinkDeep, palette.pinkSoft), onPress: () => navigation.navigate('Main', { screen: 'Knock' }) },
    { id: 'genie', label: 'Genie', icon: 'sparkles', tint: tint(palette.lavenderDeep, palette.lavenderSoft), onPress: () => useAssistantStore.getState().openAssistant() },
  ];

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <View style={[styles.topBar, { marginTop: insets.top + 6 }]}>
        <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
        <Text accessibilityRole="header" style={[styles.topTitle, { color: theme.colors.textPrimary }]}>Settings</Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scroll, { paddingBottom: 16 }]}>
        <ActiveProfileCard profile={card} onPress={() => setSwitcherOpen(true)} />
        {healthFeaturesEnabled ? (
          <SettingsSection testID="settings-fitness-card">
            <SettingsRow
              testID="settings-open-fitness"
              icon="fitness"
              label="Fitness Space"
              iconTint={tint('#159A69', '#E1F5EB')}
              divider={false}
              onPress={() => navigation.navigate(isGuest ? 'Login' : 'FitnessHome')}
            />
          </SettingsSection>
        ) : null}

        <SettingsSection label="Profile" testID="section-profile">
          {user && !isGuest && !isBusiness ? (
            <ReferralProfileTiles
              userId={user.id}
              onRefer={() => navigation.navigate('ReferEarn')}
              onRewards={() => navigation.navigate('MyRewards')}
            />
          ) : null}
          <SettingsRow
            testID="row-view-profile"
            icon="user"
            label="View profile"
            iconTint={tint(palette.skyDeep, palette.skySoft)}
            onPress={openProfile}
          />
          {!isBusiness && !isGuest ? (
            <SettingsRow
              testID="row-edit-profile"
              icon="edit"
              label="Edit profile"
              iconTint={tint(palette.aquaDeep, palette.aquaSoft)}
              onPress={() => navigation.navigate('EditProfile')}
            />
          ) : null}
          <SettingsRow
            testID="row-share-profile"
            icon="share"
            label="Share profile"
            navigates={false}
            iconTint={tint(palette.lavenderDeep, palette.lavenderSoft)}
            onPress={shareProfile}
            divider={!isBusiness && applications.length > 0}
          />
          {!isBusiness && applications.length > 0 ? (
            <SettingsRow
              testID="row-my-businesses"
              icon="store"
              label="My businesses"
              chip={pendingChip}
              iconTint={tint(palette.indigoDeep, palette.indigoSoft)}
              onPress={() => navigation.navigate('ProviderBusinesses')}
              divider={false}
            />
          ) : null}
          {!isGuest && isApiEnabled ? (
            <SettingsRow label={influencerLabel} icon="clapperboard"
              onPress={() => navigation.navigate('InfluencerWorkspace')} />
          ) : null}
        </SettingsSection>

        {isBusiness ? (
          <SettingsSection label="Business" testID="section-business">
            {activeApplication ? (
              <SettingsRow
                testID="row-business-details"
                icon="briefcase"
                label="Business details"
                chip={activeApplicationChip}
                iconTint={tint(palette.indigoDeep, palette.indigoSoft)}
                onPress={() =>
                  navigation.navigate('ProviderApplicationStatus', {
                    applicationId: activeApplication.id,
                  })
                }
              />
            ) : null}
            <TileGrid tiles={createTiles} />
          </SettingsSection>
        ) : !isGuest ? (
          <BecomeProviderCard
            actionLabel={applications.length > 0 ? 'Add business' : 'Get started'}
            onPress={addBusiness}
          />
        ) : null}

        {followRequests.length > 0 ? (
          <SettingsSection label="Follow requests" testID="section-follow-requests">
            {followRequests.map(request => {
              const follower = { id: request.follower.id, type: request.follower.type };
              return (
                <View key={request.id} style={[styles.requestCard, { borderColor: theme.colors.borderSoft }]}>
                  {request.follower.avatarUrl ? (
                    <Image source={{ uri: request.follower.avatarUrl }} style={styles.requestAvatar} />
                  ) : (
                    <View style={[styles.requestAvatar, styles.requestAvatarFallback, { backgroundColor: theme.colors.primarySoft }]}>
                      <Text style={{ color: theme.colors.primary, fontWeight: '800' }}>
                        {request.follower.displayName.charAt(0).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={styles.requestIdentity}>
                    <View style={styles.requestNameRow}>
                      <Text numberOfLines={1} style={[styles.requestName, { color: theme.colors.textPrimary }]}>
                        {request.follower.displayName}
                      </Text>
                      {request.follower.verified ? <AppIcon name="verified" size={13} color={theme.colors.primary} /> : null}
                    </View>
                    <Text style={[styles.requestType, { color: theme.colors.textSecondary }]}>
                      {request.follower.type === 'business' ? 'Business' : 'Personal'}
                    </Text>
                  </View>
                  <PressableScale
                    accessibilityLabel="Accept follow request"
                    disabled={followRequestAction.isPending}
                    style={[styles.requestAction, { backgroundColor: theme.colors.primary }]}
                    onPress={() => followRequestAction.mutate({ action: 'accept', follower })}>
                    <AppIcon name="check" size={15} color="#fff" />
                  </PressableScale>
                  <PressableScale
                    accessibilityLabel="Delete follow request"
                    disabled={followRequestAction.isPending}
                    style={[styles.requestAction, { backgroundColor: theme.colors.surfaceMuted }]}
                    onPress={() => followRequestAction.mutate({ action: 'reject', follower })}>
                    <AppIcon name="close" size={15} color={theme.colors.textPrimary} />
                  </PressableScale>
                  <PressableScale
                    accessibilityLabel="Block follow requester"
                    disabled={followRequestAction.isPending}
                    style={[styles.requestAction, { backgroundColor: theme.colors.surfaceMuted }]}
                    onPress={() => followRequestAction.mutate({ action: 'block', follower })}>
                    <AppIcon name="alert" size={15} color={theme.colors.error} />
                  </PressableScale>
                </View>
              );
            })}
          </SettingsSection>
        ) : null}

        <SettingsSection label="Activity" testID="section-activity">
          <TileGrid tiles={activityTiles} />
        </SettingsSection>

        <SettingsSection testID="section-account">
          <SettingsRow
            testID="row-account-settings"
            icon="settings"
            label="Account"
            description="Privacy, Genie data, preferences, help & legal"
            expanded={accountOpen}
            onPress={() => setAccountOpen(open => !open)}
          />
          {accountOpen ? <View>
          <SettingsRow
            testID="row-notifications"
            icon="bell"
            label="Notifications"
            onPress={() => navigation.navigate('Notifications')}
          />
          {Platform.OS === 'android' && !isGuest && isApiEnabled ? (
            <SettingsRow
              testID="row-push-notifications"
              icon="bell"
              label="Push notifications"
              onPress={() => {
                void checkNotificationPermission().then(granted => {
                  if (granted) return openNotificationSettings();
                  Alert.alert(
                    'Enable push notifications?',
                    'Get booking updates, new messages, and follow requests when Knock is closed.',
                    [
                      { text: 'Not now', style: 'cancel' },
                      { text: 'Continue', onPress: () => void requestNotificationPermission() },
                    ],
                  );
                }).catch(() => Alert.alert('Could not open notification settings'));
              }}
            />
          ) : null}
          <SettingsRow
            testID="row-privacy"
            icon="lock"
            label="Privacy"
            value={privacyMutation.isPending ? 'Saving…' : profileIsPrivate ? 'Private' : 'Public'}
            onPress={() => setProfilePrivacyOpen(true)}
          />
          <SettingsRow
            testID="row-messaging-privacy"
            icon="messages"
            label="Direct messages"
            value={privacyMutation.isPending ? 'Saving…' : profileAllowsMessages ? 'Connections' : 'Off'}
            onPress={() => privacyMutation.mutate({ allowMessages: !profileAllowsMessages })}
          />
          <SettingsRow
            testID="row-assistant-privacy"
            icon="shield-check"
            label="Genie data privacy"
            onPress={() => setPrivacyOpen(true)}
          />
          <SettingsRow
            testID="row-appearance"
            icon="sun-moon"
            label="Appearance"
            value={themeMode === 'dark' ? 'Dark' : themeMode === 'system' ? 'System' : 'Light'}
            navigates={false}
            onPress={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
          />
          {!isGuest ? (
            <SettingsRow
              testID="row-interests"
              icon="heart"
              label="Interests"
              onPress={() => navigation.navigate('InterestPreferences')}
            />
          ) : null}
          <SettingsRow
            testID="row-help"
            icon="support"
            label="Help"
            onPress={() => navigation.navigate('ComingSoon', { title: 'Help Center' })}
          />
          <SettingsRow
            testID="row-privacy-policy"
            icon="shield-check"
            label="Privacy Policy"
            onPress={() => openLegalPage('https://knock.org.in/privacypolicy/')}
          />
          <SettingsRow
            testID="row-terms"
            icon="clipboard"
            label="Terms and Conditions"
            onPress={() => openLegalPage('https://knock.org.in/termsandcondition/')}
          />
          {!isGuest ? <SettingsRow
            testID="row-close-account"
            icon="user"
            label={closingAccount ? 'Closing account…' : 'Close account'}
            tone="danger"
            navigates={false}
            onPress={closeAccount}
          /> : null}
          </View> : null}
          <SettingsRow
            testID="row-logout"
            icon="log-out"
            label="Log out"
            tone="danger"
            navigates={false}
            divider={false}
            onPress={confirmLogout}
          />
        </SettingsSection>
      </ScrollView>

      <ProfileSwitcherSheet
        visible={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        identities={identities}
        activeId={active?.id ?? null}
        onSelect={selectProfile}
        pending={pending}
        onOpenPending={id =>
          navigation.navigate('ProviderApplicationStatus', { applicationId: id })
        }
        onAddBusiness={isGuest ? undefined : addBusiness}
        onAddPersonal={isGuest ? undefined : () => navigation.navigate('EditProfile')}
        onOpenInfluencer={!isGuest && isApiEnabled && canSwitchInfluencer ? () => navigation.navigate('InfluencerWorkspace') : undefined}
      />

      <Modal
        visible={profilePrivacyOpen}
        transparent
        animationType={reduceMotion ? 'none' : 'slide'}
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setProfilePrivacyOpen(false)}>
        <View style={[styles.modalFill, { height: modalHeight }]}>
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
            onPress={() => setProfilePrivacyOpen(false)} accessible={false} />
          <View accessibilityViewIsModal style={[styles.privacySheet, styles.profilePrivacySheet, {
            paddingBottom: insets.bottom + 20,
          }]}>
            <GlassBackdrop variant="sheet" radius={glassTokens.radius.sheet} squareBottom />
            <ScrollView contentContainerStyle={styles.privacyContent}>
              <View style={styles.privacyHeading}>
                <Text accessibilityRole="header" style={[theme.typography.section, styles.privacyLabel, { color: theme.colors.textPrimary }]}>
                  Profile privacy
                </Text>
                <PressableScale accessibilityLabel="Close profile privacy" style={styles.privacyClose}
                  onPress={() => setProfilePrivacyOpen(false)}>
                  <AppIcon name="x" size={22} color={theme.colors.textPrimary} />
                </PressableScale>
              </View>
              {([false, true] as const).map(isPrivate => {
                const selected = profileIsPrivate === isPrivate;
                return <Pressable key={String(isPrivate)} accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: !canEditPrivacy }} disabled={!canEditPrivacy}
                  onPress={() => saveProfilePrivacy({ isPrivate, allowFollowRequests: true, showFollowerLists: true, allowMessages: profileAllowsMessages })}
                  style={styles.privacyChoice}>
                  <GlassBackdrop variant={selected ? 'selected' : 'dense'} radius={glassTokens.radius.card} />
                  <Text style={[theme.typography.body, styles.privacyLabel, { color: selected ? palette.white : theme.colors.textPrimary }]}>
                    {isPrivate ? 'Private profile' : 'Public profile'}
                  </Text>
                  {selected ? <AppIcon name="check" size={18} color={palette.white} /> : null}
                </Pressable>;
              })}
              <View style={[styles.privacyToggle, { borderTopColor: theme.colors.border }]}>
                <Text style={[theme.typography.body, styles.privacyLabel, { color: theme.colors.textPrimary }]}>
                  Show my profile in suggestions
                </Text>
                <Switch accessibilityLabel="Show my profile in suggestions" disabled={!canEditPrivacy}
                  value={showsInSuggestions} onValueChange={showInFollowSuggestions => saveProfilePrivacy({ showInFollowSuggestions })} />
              </View>
              {privacyMutation.isPending ? <Text accessibilityLiveRegion="polite" style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                Saving privacy settings…
              </Text> : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={privacyOpen}
        transparent
        animationType={reduceMotion ? 'none' : 'slide'}
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setPrivacyOpen(false)}>
        <View style={[styles.modalFill, { height: modalHeight }]}>
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
            onPress={() => setPrivacyOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close privacy"
          />
          <View
            style={[
              styles.privacySheet,
              { paddingBottom: insets.bottom + 20 },
            ]}>
            <GlassBackdrop variant="sheet" radius={glassTokens.radius.sheet} squareBottom />
            <View style={[styles.grabber, { backgroundColor: theme.colors.borderStrong }]} />
            <AssistantPrivacySection />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginHorizontal: 16,
    marginBottom: 8,
  },
  topTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '800' },
  scroll: { paddingHorizontal: 16, paddingTop: 8, gap: 20 },
  requestCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  requestAvatar: { width: 40, height: 40, borderRadius: 20 },
  requestAvatarFallback: { alignItems: 'center', justifyContent: 'center' },
  requestIdentity: { flex: 1, minWidth: 0 },
  requestNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  requestName: { flexShrink: 1, fontSize: 14, fontWeight: '700' },
  requestType: { fontSize: 12, marginTop: 2 },
  requestAction: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalFill: { position: 'absolute', top: 0, left: 0, right: 0, justifyContent: 'flex-end' },
  privacySheet: {
    borderTopLeftRadius: glassTokens.radius.sheet,
    borderTopRightRadius: glassTokens.radius.sheet,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, marginBottom: 12 },
  profilePrivacySheet: { maxHeight: '85%' },
  privacyContent: { gap: 10 },
  privacyHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  privacyLabel: { flex: 1 },
  privacyClose: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  privacyChoice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  privacyToggle: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, marginTop: 8 },
});
