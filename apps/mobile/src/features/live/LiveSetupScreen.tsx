import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
} from 'react-native-vision-camera';
import { GlassIconButton } from '@/features/reels/ui/GlassIconButton';
import { createGroupChatId } from '@/features/messages/groupChatClient';
import {
  GlassActionDialog,
  type GlassDialogContent,
} from '@/shared/components/GlassActionDialog';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import type { RootStackParamList } from '@/shared/navigation/types';
import { LiveAction, LiveNotice, liveColors } from './LiveChrome';
import {
  createLiveSession,
  getLiveSchedule,
  isLiveSessionId,
  liveKeys,
  liveScheduleKey,
  prepareLiveSchedule,
  useLiveConfig,
  useLiveForeground,
  type LiveAudience,
} from './liveApi';

const audLabel = {
  public: 'Public on Knock',
  followers: 'Followers only',
} as const;
type Props = NativeStackScreenProps<RootStackParamList, 'LiveSetup'>;

export function LiveSetupScreen({ navigation, route }: Props) {
  const config = useLiveConfig();
  const identities = useActiveProfile();
  const query = useQueryClient();
  const scheduleId = route.params?.scheduleId;
  const scheduleViewer = route.params?.scheduleViewer;
  const scheduled = useQuery({
    queryKey: [
      ...liveScheduleKey,
      'prepare',
      scheduleId,
      scheduleViewer?.type,
      scheduleViewer?.id,
    ],
    queryFn: ({ signal }) =>
      getLiveSchedule(scheduleId!, scheduleViewer!, signal),
    enabled: Boolean(isLiveSessionId(scheduleId) && scheduleViewer),
    retry: false,
  });
  const schedule = scheduled.isError ? undefined : scheduled.data?.schedule;
  const selected = useRef<{ key: string; id: string } | undefined>(undefined);
  const pending = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [profileId, setProfileId] = useState<string>();
  const [audience, setAudience] = useState<LiveAudience>('public');
  const [practice, setPractice] = useState(false);
  const [muted, setMuted] = useState(false);
  const [position, setPosition] = useState<'front' | 'back'>('front');
  const [dialog, setDialog] = useState<GlassDialogContent>();
  const focused = useIsFocused();
  const appActive = useLiveForeground();
  const insets = useSafeAreaInsets();
  const camera = useCameraPermission();
  const mic = useMicrophonePermission();
  const device = useCameraDevice(position);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const approved = identities.identities.filter(identity =>
    config.data?.approvedProfiles.some(
      item =>
        item.id === identity.id && item.type === identityProfileType(identity),
    ),
  );
  const profile = scheduleId
    ? approved.find(
        item =>
          item.id === schedule?.hostProfile.id &&
          identityProfileType(item) === schedule.hostProfile.type,
      )
    : approved.find(item => item.id === profileId) ??
      approved.find(item => item.id === identities.active?.id) ??
      approved[0];
  const current = config.data?.activeSession;
  const chosenTitle = schedule?.title ?? title;
  const canPrepare =
    !scheduleId ||
    Boolean(
      schedule?.isHost &&
        schedule.status === 'scheduled' &&
        new Date(schedule.startsAt).getTime() <= Date.now(),
    );
  const close = () =>
    navigation.canGoBack()
      ? navigation.goBack()
      : navigation.navigate('Main', { screen: 'Flash' });

  async function begin() {
    if (
      !profile ||
      !chosenTitle.trim() ||
      !canPrepare ||
      pending.current ||
      !camera.hasPermission ||
      !device
    )
      return;
    const input = {
      title: chosenTitle.trim(),
      hostProfile: { type: identityProfileType(profile), id: profile.id },
      audience: schedule?.audience ?? audience,
      practice: !scheduleId && practice,
    };
    const key = JSON.stringify(input);
    if (selected.current?.key !== key)
      selected.current = { key, id: createGroupChatId() };
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const { session } = await (scheduleId
        ? prepareLiveSchedule(scheduleId)
        : createLiveSession({
            ...input,
            clientRequestId: selected.current.id,
          }));
      void query.invalidateQueries({ queryKey: liveKeys.config });
      if (scheduleId)
        void query.invalidateQueries({ queryKey: liveScheduleKey });
      if (mounted.current && navigation.isFocused())
        navigation.replace('LiveRoom', {
          sessionId: session.id,
          viewer: input.hostProfile,
          setup: {
            start: !input.practice,
            muted: muted || !mic.hasPermission,
            position,
          },
        });
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error
            ? cause.message
            : 'Could not prepare Live. Try again.',
        );
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function openProfiles() {
    setDialog({
      title: 'Broadcast as',
      buttons: [
        ...approved.map(item => ({
          text: item.name,
          onPress: () => setProfileId(item.id),
        })),
        { text: 'Cancel', style: 'cancel' },
      ],
    });
  }

  function openAudiences() {
    setDialog({
      title: 'Audience',
      buttons: [
        { text: audLabel.public, onPress: () => setAudience('public') },
        { text: audLabel.followers, onPress: () => setAudience('followers') },
        { text: 'Cancel', style: 'cancel' },
      ],
    });
  }

  if (
    config.isLoading ||
    identities.isLoading ||
    (scheduleId && scheduled.isLoading) ||
    config.isError ||
    !config.data?.enabled ||
    !profile ||
    current ||
    !canPrepare
  ) {
    const loading =
      config.isLoading ||
      identities.isLoading ||
      Boolean(scheduleId && scheduled.isLoading);
    const titleText = loading
      ? 'Preparing Live…'
      : current
      ? 'Resume Live'
      : config.isError
      ? 'Could not load Live'
      : !config.data?.enabled
      ? 'Live is unavailable'
      : !canPrepare
      ? 'Scheduled Live is unavailable'
      : 'Live approval required';
    return (
      <View style={styles.page}>
        <StatusBar barStyle="light-content" />
        <LiveNotice
          title={titleText}
          detail={
            current?.title ??
            (!loading && !config.isError && config.data?.enabled
              ? 'An admin needs to approve a profile before it can host.'
              : undefined)
          }
          loading={loading}
        >
          {current ? (
            <LiveAction
              emphasis="primary"
              label={current.practice ? 'Resume practice' : 'Resume session'}
              onPress={() =>
                navigation.replace('LiveRoom', {
                  sessionId: current.id,
                  viewer: {
                    id: current.hostProfile.id,
                    type: current.hostProfile.type,
                  },
                })
              }
            />
          ) : null}
          {config.isError ? (
            <LiveAction label="Retry" onPress={() => void config.refetch()} />
          ) : null}
          <LiveAction label="Close" onPress={close} />
        </LiveNotice>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <StatusBar barStyle="light-content" />
      {camera.hasPermission && device && !busy ? (
        <Camera
          style={StyleSheet.absoluteFill}
          device={device}
          isActive={focused && appActive}
          resizeMode="cover"
          onError={cause => setError(cause.message)}
        />
      ) : null}
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <GlassIconButton
              size={48}
              icon="close"
              accessibilityLabel="Close Live setup"
              onPress={close}
              disabled={busy}
            />
            <Text accessibilityRole="header" style={styles.heading}>
              Live setup
            </Text>
            <GlassIconButton
              size={48}
              icon="switch-camera"
              accessibilityLabel="Flip camera"
              onPress={() =>
                setPosition(value => (value === 'front' ? 'back' : 'front'))
              }
              disabled={!camera.hasPermission || busy}
            />
            <GlassIconButton
              size={48}
              icon={muted || !mic.hasPermission ? 'mic-off' : 'mic'}
              accessibilityLabel={
                !mic.hasPermission
                  ? 'Allow microphone access'
                  : muted
                  ? 'Unmute microphone'
                  : 'Mute microphone'
              }
              disabled={busy}
              onPress={() => {
                if (mic.hasPermission) setMuted(value => !value);
                else if (mic.canRequestPermission)
                  void mic.requestPermission().then(granted => {
                    if (granted) setMuted(false);
                  });
                else void Linking.openSettings();
              }}
            />
          </View>
          <View style={styles.preview}>
            {!camera.hasPermission ? (
              <View style={styles.panel}>
                <Text style={styles.label}>
                  Camera access is required to host.
                </Text>
                <LiveAction
                  label={
                    camera.canRequestPermission
                      ? 'Allow camera access'
                      : 'Open camera settings'
                  }
                  onPress={() => {
                    if (camera.canRequestPermission)
                      void camera.requestPermission();
                    else void Linking.openSettings();
                  }}
                />
              </View>
            ) : !device ? (
              <Text style={styles.label}>No camera is available.</Text>
            ) : null}
          </View>
          <View style={styles.panel}>
            <Text style={styles.label}>Title</Text>
            <TextInput
              accessibilityLabel="Live title"
              placeholder="What are you going live about?"
              placeholderTextColor={liveColors.muted}
              editable={!busy && !scheduleId}
              value={chosenTitle}
              onChangeText={setTitle}
              maxLength={120}
              style={styles.input}
            />
            <LiveAction
              label={`Broadcast as ${profile.name}`}
              icon="profile"
              onPress={openProfiles}
              disabled={busy || Boolean(scheduleId) || approved.length < 2}
            />
            {!practice ? (
              <LiveAction
                label={audLabel[schedule?.audience ?? audience]}
                icon={audience === 'public' ? 'globe' : 'users'}
                onPress={openAudiences}
                disabled={busy || Boolean(scheduleId)}
              />
            ) : null}
            {!scheduleId ? (
              <LiveAction
                label={
                  practice ? 'Audience: Private practice' : 'Switch to practice'
                }
                icon={practice ? 'lock' : 'video'}
                onPress={() => setPractice(value => !value)}
                disabled={busy}
              />
            ) : null}
            {practice ? (
              <Text style={styles.support}>
                Practice is private. Followers won’t be notified. Tap the
                practice control to choose an audience.
              </Text>
            ) : null}
            {!mic.hasPermission ? (
              <Text style={styles.support}>
                Microphone access is off. You can start muted.
              </Text>
            ) : null}
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            <LiveAction
              emphasis="primary"
              label={practice ? 'Start practice' : 'Go Live'}
              onPress={() => void begin()}
              disabled={!chosenTitle.trim() || !camera.hasPermission || !device}
              busy={busy}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {dialog ? (
        <GlassActionDialog
          content={dialog}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: liveColors.background },
  fill: { flex: 1 },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 580,
    alignSelf: 'center',
    paddingHorizontal: 12,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    padding: 6,
    backgroundColor: liveColors.panel,
    borderRadius: 24,
  },
  heading: { flex: 1, color: liveColors.text, fontSize: 20, fontWeight: '800' },
  preview: { flex: 1, minHeight: 100, justifyContent: 'center' },
  panel: {
    backgroundColor: liveColors.panel,
    borderRadius: 24,
    gap: 8,
    padding: 12,
  },
  label: { color: liveColors.text, fontSize: 16, fontWeight: '700' },
  input: {
    minHeight: 48,
    color: liveColors.text,
    fontSize: 16,
    backgroundColor: '#282934',
    borderRadius: 14,
    paddingHorizontal: 12,
  },
  support: { color: liveColors.muted, fontSize: 14 },
  error: { color: liveColors.error, fontSize: 14 },
});
