import { useContentProfileQuery } from '@/shared/api/storyHooks';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Keyboard, Share, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Channel, MessageComposer, MessageList, WithComponents } from 'stream-chat-react-native';
import type { Channel as StreamChannel, LocalMessage } from 'stream-chat';
import { ConversationChatProvider, useStreamChat } from '@/shared/providers/StreamChatProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { RootStackParamList } from '@/shared/navigation/types';
import { UserCallActions } from '@/features/calls/components/UserCallActions';
import { IconButton } from '@/shared/components/IconButton';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { blockProfile } from '@/shared/api/profileFollows';
import { reportConversation, type PublisherRef } from '@/shared/api/messagesClient';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { useConversationReadReceipt } from '../useConversationReadReceipt';
import { DirectChatContent } from '../components/DirectChatContent';
import { directMessageReactions, directReactionComponents } from '../components/DirectMessageReactionPicker';
import type { GroupProfile, GroupProfileRef } from '@anticlock/contracts';
import { profileShareMessage } from '@/features/settings/profileHubModel';
import { DirectConversationDetails, type ConversationDetailSection } from '../components/DirectConversationDetails';
import { ConversationPreferenceEdit } from '../components/ConversationPreferenceEdit';
import { DirectChatGroups } from '../components/DirectChatGroups';
import { GroupActions } from '../components/GroupChatUI';
import { DirectChatHistory } from '../components/DirectChatHistory';
import { directMessageActions } from '../directChatMessageActions';
import { DirectMessageInfoSheet } from '../components/MessageInfoSheet';
import { exportDirectChat, markDirectHistoryCleared } from '../directChatHistory';
import { conversationAccents, updateConversationPreferences, useConversationPreferences, type ConversationPreferences } from '../directConversationPreferences';
import { freeChatTempStorage } from '../groupDocuments';

type Panel = 'chat' | 'details' | 'search' | 'starred' | 'alias' | 'list';

const reportReasons = [
  { label: 'Spam', value: 'spam' },
  { label: 'Harassment', value: 'harassment' },
  { label: 'Impersonation', value: 'impersonation' },
  { label: 'Unsafe content', value: 'unsafe' },
  { label: 'Other', value: 'other' },
] as const;

type ProfileMember = {
  user_id?: string;
  profile_id?: string;
  name?: string;
  handle?: string | null;
  image?: string | null;
  profile_type?: 'personal' | 'business';
};

function membersOf(channel: StreamChannel | null) {
  return ((channel?.data as any)?.profile_members ?? []) as ProfileMember[];
}

export function ThreadScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<RootStackParamList, 'Thread'>>();
  const { client, isReady, isConnecting, error: connectionError, retry: reconnect } = useStreamChat();
  const [channel, setChannel] = useState<StreamChannel | null>(null);
  const [panel, setPanel] = useState<Panel>('chat');
  const detailsOpen = panel !== 'chat';
  const [menu, setMenu] = useState<'theme' | 'report' | null>(null);
  const [targetMessageId, setTargetMessageId] = useState<string>();
  const [messageInfo, setMessageInfo] = useState<{ cid: string; message: LocalMessage }>();
  const [muted, setMuted] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const currentAction = useRef<AbortController | null>(null);
  useEffect(() => () => currentAction.current?.abort(), [channel]);
  const preferences = useConversationPreferences(client?.userID);
  const preference = preferences[channel?.id ?? ''];
  const readReceipt = useConversationReadReceipt(channel, panel === 'chat');
  const closeMessageInfo = useCallback(() => setMessageInfo(undefined), []);
  useEffect(() => {
    if (!readReceipt.visible) closeMessageInfo();
  }, [closeMessageInfo, readReceipt.visible]);
  const backFromPanel = useCallback(() => {
    Keyboard.dismiss();
    setPanel(current => current === 'details' ? 'chat' : 'details');
  }, []);

  useEffect(() => {
    if (!detailsOpen) return;
    navigation.setOptions?.({ gestureEnabled: false });
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigation.isFocused?.() === false) return false;
      backFromPanel();
      return true;
    });
    return () => {
      subscription.remove();
      navigation.setOptions?.({ gestureEnabled: true });
    };
  }, [backFromPanel, navigation, detailsOpen]);

  useEffect(() => {
    const readMute = () => setMuted(channel?.muteStatus?.().muted ?? false);
    readMute();
    const subscription = client?.on('notification.channel_mutes_updated', readMute);
    return () => subscription?.unsubscribe();
  }, [channel, client]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [, refreshUser] = useState(0);
  useEffect(() => {
    const listener = client?.on('user.updated', () => refreshUser(value => value + 1));
    return () => listener?.unsubscribe();
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    let listener: { unsubscribe: () => void } | undefined;
    setChannel(null);
    setPanel('chat');
    setTargetMessageId(undefined);
    setPendingAction(null);
    setMenu(null);
    if (!client || !isReady) {
      setLoading(isConnecting);
      return;
    }
    const loadChannel = async () => {
      setLoading(true);
      setError(null);
      try {
        const channelId = route.params.channelId || route.params.conversationId;
        const ch = client.channel(route.params.channelType || 'messaging', channelId);
        await ch.watch();
        if ((ch.data as any)?.frozen) throw new Error('This conversation is unavailable.');
        if (cancelled) return;
        setChannel(ch);
        listener = ch.on('channel.updated', event => {
          if ((event.channel as any)?.frozen) setError('This conversation is no longer available.');
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not load this conversation.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadChannel();
    return () => {
      cancelled = true;
      listener?.unsubscribe();
    };
  }, [client, isReady, isConnecting, route.params.channelId, route.params.channelType, route.params.conversationId, retry]);

  const profileMembers = membersOf(channel);
  const peerProfile = profileMembers.find(member => member.user_id !== client?.userID);
  const ownProfile = profileMembers.find(member => member.user_id === client?.userID);
  const peerUser = peerProfile?.user_id ? channel?.state.members[peerProfile.user_id]?.user : undefined;
  const streamedName = (peerProfile?.profile_type === 'personal' ? peerUser?.name : undefined) ?? peerProfile?.name ?? route.params.profile?.displayName ?? 'Chat';
  const streamedHandle = peerProfile?.profile_type === 'personal' ? (peerUser as any)?.username ?? peerProfile?.handle : peerProfile?.handle;
  const streamedAvatar = peerProfile?.profile_type === 'personal' && peerUser
    ? peerUser.image ?? null
    : peerProfile ? peerProfile.image ?? null : route.params.profile?.avatarUrl ?? null;
  const profileType = route.params.profile?.type ?? peerProfile?.profile_type;
  const peerRef: PublisherRef | null = peerProfile?.profile_id && peerProfile.profile_type
    ? { id: peerProfile.profile_id, type: peerProfile.profile_type }
    : route.params.profile ? { id: route.params.profile.id, type: route.params.profile.type } : null;
  const ownRef: PublisherRef | null = ownProfile?.profile_id && ownProfile.profile_type
    ? { id: ownProfile.profile_id, type: ownProfile.profile_type }
    : null;
  const shareViewer: GroupProfileRef | null = ownProfile?.profile_id && ownProfile.profile_type
    ? { id: ownProfile.profile_id, type: ownProfile.profile_type }
    : client?.userID && /^[0-9a-f-]{36}$/i.test(client.userID) ? { id: client.userID, type: 'personal' } : null;
  const currentProfile = useContentProfileQuery(peerRef?.type, peerRef?.id, ownRef);
  const publisher = currentProfile.data?.publisher;
  const profileName = publisher?.displayName ?? streamedName;
  const title = preference?.alias ?? profileName;
  const handle = publisher ? publisher.handle : streamedHandle;
  const avatarUrl = publisher ? publisher.avatarUrl : streamedAvatar;

  const clearForMe = useCallback(async () => {
    if (!channel || !client?.userID) return;
    try {
      const clearedAt = Date.now();
      await channel.hide(client.userID, true);
      if (shareViewer) markDirectHistoryCleared(shareViewer, channel.cid, clearedAt);
      navigation.goBack();
    } catch {
      Alert.alert('Couldn’t clear chat', 'Please try again.');
    }
  }, [channel, client?.userID, navigation, shareViewer]);

  const sendReport = async (reason: 'spam' | 'harassment' | 'impersonation' | 'unsafe' | 'other') => {
    if (!channel?.id || !ownRef || !peerRef) return;
    try {
      await reportConversation(channel.id, ownRef, peerRef, reason);
      Alert.alert('Report sent', 'Thanks. Our safety team can now review this conversation.');
    } catch (cause) {
      Alert.alert('Couldn’t send report', cause instanceof Error ? cause.message : 'Please try again.');
    }
  };

  const confirmBlock = () => {
    if (!ownRef || !peerRef) return;
    Alert.alert(`Block ${title}?`, 'They will no longer be able to see or continue this chat.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: async () => {
          try {
            await blockProfile(ownRef, peerRef);
            navigation.goBack();
          } catch (cause) {
            Alert.alert('Couldn’t block profile', cause instanceof Error ? cause.message : 'Please try again.');
          }
        },
      },
    ]);
  };

  const confirmClear = () => Alert.alert('Clear chat for you?', 'This clears the conversation history from your inbox. The other person keeps their copy.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Clear chat', style: 'destructive', onPress: () => void clearForMe() },
  ]);

  if (loading || (!isReady && isConnecting)) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]} edges={['top', 'bottom']}>
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>Loading conversation…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!client || !isReady || !channel || error) {
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]} edges={['top', 'bottom']}>
        <View style={styles.centerContainer}>
          <AppIcon name="messages" size={34} color={theme.colors.textTertiary} />
          <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>Chat unavailable</Text>
          <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>{error ?? connectionError ?? 'Reconnect to load this conversation.'}</Text>
          <PressableScale accessibilityLabel="Retry conversation" style={[styles.retryButton, { backgroundColor: theme.colors.primary }]} onPress={() => {
            if (!client || !isReady) reconnect();
            setRetry(value => value + 1);
          }}>
            <Text style={styles.retryText}>Try again</Text>
          </PressableScale>
        </View>
      </SafeAreaView>
    );
  }

  const sharedFrame = channel.id && shareViewer ? { id: channel.id, viewer: shareViewer, name: title } : null;
  const peer: GroupProfile | null = peerRef
    ? { ...peerRef, displayName: profileName, avatarUrl, handle: handle ?? null }
    : null;
  const updatePreference = (update: Partial<ConversationPreferences>) => {
    if (client.userID && channel.id) updateConversationPreferences(client.userID, channel.id, update);
  };
  const runAction = async (id: string, operation: (signal: AbortSignal) => Promise<unknown>) => {
    if (currentAction.current && !currentAction.current.signal.aborted) return;
    const controller = new AbortController();
    currentAction.current = controller;
    setPendingAction(id);
    try {
      await operation(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) Alert.alert('Could not complete action', cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      if (currentAction.current === controller) {
        currentAction.current = null;
        if (!controller.signal.aborted) setPendingAction(null);
      }
    }
  };
  const openShared = (photosOnly = false) => {
    if (!sharedFrame) return;
    navigation.navigate('ChatSharedMedia', {
      type: 'direct', conversationId: sharedFrame.id, viewerProfile: sharedFrame.viewer,
      ...(photosOnly ? { photosOnly: true } : {}),
    });
  };
  const sections: ConversationDetailSection[] = [
    { key: 'contact', rows: peerRef ? [
      { id: 'contact', label: 'Contact details', icon: 'profile', onPress: () => navigateToProfile(navigation, peerRef) },
    ] : [] },
    { key: 'content', title: 'Conversation content', rows: [
      ...(sharedFrame ? [
        { id: 'media', label: 'Media, links and documents', icon: 'images' as const, onPress: () => openShared() },
        { id: 'starred', label: 'Starred messages', icon: 'star' as const, onPress: () => setPanel('starred') },
        { id: 'photos', label: 'Save to Photos', icon: 'image' as const, onPress: () => openShared(true) },
      ] : []),
      { id: 'storage', label: 'Free up storage', icon: 'package', description: 'Clean up temporary chat downloads on this device', busy: pendingAction === 'storage',
        onPress: () => void runAction('storage', async () => {
          const bytes = await freeChatTempStorage();
          Alert.alert('Chat storage', bytes ? `Freed ${(bytes / 1024 / 1024).toFixed(2)} MB of temporary files.` : 'There are no leftover chat downloads to remove.');
        }) },
    ] },
    { key: 'preferences', title: 'Chat preferences', rows: [
      { id: 'notifications', label: 'Notifications', icon: muted ? 'bell-off' : 'bell', value: muted ? 'Muted' : 'On',
        busy: pendingAction === 'notifications', onPress: () => void runAction('notifications', async () => {
          if (muted) await channel.unmute();
          else await channel.mute();
          setMuted(!muted);
        }) },
      { id: 'theme', label: 'Chat theme', icon: 'sun-moon', value: preference?.theme ?? 'Default',
        onPress: () => setMenu('theme') },
    ] },
    { key: 'manage', title: 'Manage conversation', rows: [
      ...(peerRef ? [{ id: 'share', label: 'Share contact', icon: 'share' as const, onPress: () =>
        void runAction('share', () => Share.share({ message: profileShareMessage({ ...peerRef, name: profileName }) })) }] : []),
      { id: 'favorite', label: preference?.favorite ? 'Remove from Favourites' : 'Add to Favourites',
        icon: 'heart', onPress: () => updatePreference({ favorite: !preference?.favorite }) },
      { id: 'list', label: 'Add to list', icon: 'clipboard-list', value: preference?.list, onPress: () => setPanel('list') },
      ...(sharedFrame ? [{ id: 'export', label: 'Export chat', icon: 'arrow-up' as const, description: 'Save a text transcript',
        busy: pendingAction === 'export', onPress: () => void runAction('export', signal => exportDirectChat(channel, title, sharedFrame.viewer, signal)) }] : []),
      { id: 'clear', label: 'Clear chat for me', icon: 'trash', destructive: true, onPress: confirmClear },
    ] },
    { key: 'safety', title: 'Safety', rows: ownRef && peerRef ? [
      { id: 'block', label: 'Block profile', icon: 'lock', destructive: true, onPress: confirmBlock },
      { id: 'report', label: 'Report conversation', icon: 'flag', destructive: true, onPress: () => setMenu('report') },
    ] : [] },
  ];
  const themeOptions = (Object.keys(conversationAccents) as Array<keyof typeof conversationAccents>).map(name => ({
    title: name,
    icon: 'check' as const,
    onPress: () => updatePreference({ theme: name }),
  }));

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]} edges={detailsOpen ? [] : sharedFrame ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right']}>
      <View style={panel === 'chat' ? styles.chatBody : styles.hidden} accessibilityElementsHidden={panel !== 'chat'} importantForAccessibility={panel === 'chat' ? 'auto' : 'no-hide-descendants'}>
      <View style={[styles.chatHeader, { borderBottomColor: theme.colors.borderSoft }]}>
        <IconButton name="back" accessibilityLabel="Back to Knock" onPress={() => navigation.goBack()} glass={false} />
        <PressableScale
          style={styles.profileAction}
          accessibilityLabel={`Open conversation details for ${title}`}
          onPress={() => { Keyboard.dismiss(); setPanel('details'); }}>
          <ProfileAvatar plain name={title} uri={avatarUrl} size={40} business={profileType === 'business'} onImageError={() => void currentProfile.refetch()} />
          <View style={styles.profileText}>
            <Text numberOfLines={1} style={[theme.typography.section, { color: theme.colors.textPrimary }]}>{title}</Text>
            <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {handle ? `@${handle}` : profileType === 'business' ? 'Business profile' : 'Direct message'}{ownProfile?.name ? ` · As ${ownProfile.name}` : ''}
            </Text>
          </View>
        </PressableScale>
        {peerRef && shareViewer ? <UserCallActions
          name={title}
          profileId={peerRef.id}
          profileType={peerRef.type}
          avatarUrl={avatarUrl}
          viewerProfile={shareViewer}
        /> : null}

      </View>
      {readReceipt.visible || sharedFrame ? <ConversationChatProvider accent={preference?.theme ? conversationAccents[preference.theme] : undefined}>
      <WithComponents overrides={directReactionComponents}>
      <Channel
        channel={channel}
        messageActions={directMessageActions(shareViewer, channel, message => {
          Keyboard.dismiss();
          setMessageInfo({ cid: channel.cid, message });
        })}
        supportedReactions={directMessageReactions}
        enforceUniqueReaction
        reactionListPosition="bottom"
        reactionListType="segmented"
        markReadOnMount
        doMarkReadRequest={readReceipt.markRead}
        keyboardVerticalOffset={0}
        additionalKeyboardAvoidingViewProps={{ style: styles.chatBody }}>
        {sharedFrame ? <DirectChatContent
          channel={channel} frame={sharedFrame} visible={readReceipt.visible && panel === 'chat'}
          targetMessageId={targetMessageId} onTargetMessageHandled={() => setTargetMessageId(undefined)}
          sharePayload={route.params.sharePayload} shareCaption={route.params.shareCaption}
        /> : <>
          <MessageList />
          <MessageComposer />
        </>}
      </Channel>
      </WithComponents>
      </ConversationChatProvider> : null}
      </View>
      {readReceipt.visible && messageInfo?.cid === channel.cid ? (
        <DirectMessageInfoSheet
          channel={channel}
          message={messageInfo.message}
          peer={peer && peerProfile?.user_id ? { userId: peerProfile.user_id, profile: peer } : undefined}
          onClose={closeMessageInfo}
        />
      ) : null}
      {panel !== 'chat' ? <View style={styles.chatBody}>
        {panel === 'details' ? <DirectConversationDetails
          name={title}
          subtitle={handle ? `@${handle}` : profileType === 'business' ? 'Business profile' : 'Knock profile'}
          avatarUrl={avatarUrl}
          business={profileType === 'business'}
          onBack={backFromPanel}
          onEdit={sharedFrame ? () => setPanel('alias') : undefined}
          quickActions={sharedFrame ? [
            ...(peerRef ? [
              { id: 'voice', label: 'Voice', icon: 'phone' as const, onPress: () => navigation.navigate('Call', { mode: 'audio', name: title, avatarUrl, targetProfile: peerRef, viewerProfile: sharedFrame.viewer }) },
              { id: 'video', label: 'Video', icon: 'video' as const, onPress: () => navigation.navigate('Call', { mode: 'video', name: title, avatarUrl, targetProfile: peerRef, viewerProfile: sharedFrame.viewer }) },
            ] : []),
            { id: 'search', label: 'Search', icon: 'search', onPress: () => setPanel('search') },
          ] : []}
          groups={peer && shareViewer ? <DirectChatGroups
            viewer={shareViewer}
            peer={peer}
            onCreateGroup={() => navigation.navigate('NewGroup', { selectedProfile: peer, viewerProfile: shareViewer })}
            onOpenGroup={id => navigation.navigate('GroupThread', { conversationId: id, viewerProfile: shareViewer })}
          /> : undefined}
          sections={sections}
        /> : null}
        {(panel === 'search' || panel === 'starred') && sharedFrame ? (
          <DirectChatHistory
            channel={channel}
            viewer={sharedFrame.viewer}
            mode={panel}
            onClose={backFromPanel}
            onOpenMessage={id => { setTargetMessageId(id); setPanel('chat'); }}
          />
        ) : null}
        {panel === 'alias' || panel === 'list' ? (
          <ConversationPreferenceEdit key={panel} field={panel} value={preference?.[panel]}
            lists={[...new Set(Object.values(preferences).flatMap(item => item.list ? [item.list] : []))].sort()}
            onBack={backFromPanel}
            onSave={value => { updatePreference({ [panel]: value || undefined }); setPanel('details'); }}
          />
        ) : null}
        <GroupActions
          visible={menu !== null}
          title={menu === 'report' ? 'Why are you reporting this chat?' : 'Chat theme'}
          onClose={() => setMenu(null)}
          actions={menu === 'report'
            ? reportReasons.map(reason => ({ title: reason.label, onPress: () => void sendReport(reason.value) }))
            : [{ title: 'Default', onPress: () => updatePreference({ theme: undefined }) }, ...themeOptions]}
        />
      </View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  chatBody: { flex: 1, minHeight: 0 },
  hidden: { display: 'none' },
  chatHeader: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  profileAction: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  profileText: { flex: 1, minWidth: 0 },
  chatAvatar: { width: 40, height: 40, borderRadius: 20 },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  centerContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  statusText: { fontSize: 14, textAlign: 'center' },
  retryButton: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20 },
  retryText: { color: '#fff', fontWeight: '700' },
});
