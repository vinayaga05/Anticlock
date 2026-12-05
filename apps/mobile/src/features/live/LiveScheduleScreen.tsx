import React, { useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import DateTimePicker, {
  DateTimePickerAndroid,
} from '@react-native-community/datetimepicker';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { GroupProfileRef } from '@anticlock/contracts';
import { createGroupChatId } from '@/features/messages/groupChatClient';
import {
  GlassActionDialog,
  type GlassDialogContent,
} from '@/shared/components/GlassActionDialog';
import { useAuth } from '@/shared/context/AuthProvider';
import type { RootStackParamList } from '@/shared/navigation/types';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { knownZone, scheduleTime } from './liveScheduleTime';
import { LiveAction, LiveNotice, liveColors } from './LiveChrome';
import {
  changeLiveSchedule,
  createLiveSchedule,
  getLiveSchedule,
  isLiveSessionId,
  liveScheduleKey,
  setLiveReminder,
  useLiveConfig,
  useLiveForeground,
  type LiveAudience,
  type LiveSchedule,
  type LiveScheduleFields,
} from './liveApi';

type Props = NativeStackScreenProps<RootStackParamList, 'LiveSchedule'>;

export function LiveScheduleScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const focused = useIsFocused();
  const foreground = useLiveForeground();
  const { active } = useActiveProfile();
  const id = route.params?.scheduleId;
  const viewer =
    route.params?.viewer ??
    (active ? { id: active.id, type: identityProfileType(active) } : undefined);
  const query = useQuery({
    queryKey: [
      ...liveScheduleKey,
      'detail',
      user?.id,
      id,
      viewer?.type,
      viewer?.id,
    ],
    queryFn: ({ signal }) => getLiveSchedule(id!, viewer!, signal),
    enabled: Boolean(
      user?.id && isLiveSessionId(id) && viewer && focused && foreground,
    ),
    retry: false,
    refetchInterval: 20_000,
  });
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<GlassDialogContent>();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const close = () =>
    navigation.canGoBack()
      ? navigation.goBack()
      : navigation.navigate('Main', { screen: 'Flash' });
  const schedule =
    query.isError || !query.isFetchedAfterMount
      ? undefined
      : query.data?.schedule;

  async function act(operation: () => Promise<{ schedule: LiveSchedule }>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback('');
    try {
      const { schedule: next } = await operation();
      void client.invalidateQueries({ queryKey: liveScheduleKey });
      if (!id)
        navigation.replace('LiveSchedule', {
          scheduleId: next.id,
          viewer: next.hostProfile,
        });
      else await query.refetch();
      setEditing(false);
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : 'Could not update this Live.',
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function cancel(item: LiveSchedule) {
    setDialog({
      title: 'Cancel this scheduled Live?',
      message: item.title,
      buttons: [
        { text: 'Keep scheduled', style: 'cancel' },
        {
          text: 'Cancel Live',
          style: 'destructive',
          onPress: () => void act(() => changeLiveSchedule(item.id)),
        },
      ],
    });
  }

  const form = !id || Boolean(schedule && editing);
  return (
    <View style={styles.page}>
      {form ? (
        <ScheduleForm
          existing={schedule}
          busy={busy}
          feedback={feedback}
          close={id ? () => setEditing(false) : close}
          onSubmit={(fields, hostProfile, requestId) =>
            void act(() =>
              schedule
                ? changeLiveSchedule(schedule.id, fields)
                : createLiveSchedule({ ...fields, id: requestId, hostProfile }),
            )
          }
        />
      ) : schedule ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
          ]}
        >
          <LiveAction label="Close" icon="back" onPress={close} />
          <Text accessibilityRole="header" style={styles.heading}>
            {schedule.title}
          </Text>
          <Text style={styles.text}>{schedule.host?.displayName}</Text>
          <Text style={styles.text}>
            {scheduleTime(schedule.startsAt, schedule.timezone)}
          </Text>
          <Text style={styles.text}>
            {schedule.audience === 'public'
              ? 'Public on Knock'
              : 'Followers only'}
          </Text>
          {schedule.status === 'canceled' ? (
            <Text style={styles.text}>This Live was canceled.</Text>
          ) : null}
          {schedule.status === 'started' && schedule.sessionId ? (
            <LiveAction
              emphasis="primary"
              label="Open Live"
              onPress={() =>
                navigation.navigate('LiveRoom', {
                  sessionId: schedule.sessionId!,
                  viewer,
                })
              }
            />
          ) : null}
          {schedule.status === 'scheduled' && schedule.isHost ? (
            <>
              <LiveAction
                emphasis="primary"
                label="Open camera setup"
                disabled={
                  new Date(schedule.startsAt).getTime() > Date.now() || busy
                }
                onPress={() =>
                  navigation.navigate('LiveSetup', {
                    scheduleId: schedule.id,
                    scheduleViewer: schedule.hostProfile,
                  })
                }
              />
              <LiveAction
                label="Reschedule"
                disabled={busy}
                onPress={() => setEditing(true)}
              />
              <LiveAction
                label="Cancel Live"
                disabled={busy}
                onPress={() => cancel(schedule)}
              />
            </>
          ) : null}
          {schedule.status === 'scheduled' &&
          !schedule.isHost &&
          viewer &&
          (schedule.reminded ||
            new Date(schedule.startsAt).getTime() > Date.now()) ? (
            <LiveAction
              emphasis="primary"
              label={schedule.reminded ? 'Remove reminder' : 'Remind me'}
              busy={busy}
              onPress={() =>
                void act(() =>
                  setLiveReminder(schedule.id, viewer, !schedule.reminded),
                )
              }
            />
          ) : null}
          {feedback ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {feedback}
            </Text>
          ) : null}
        </ScrollView>
      ) : (
        <LiveNotice
          title={
            query.isError || !isLiveSessionId(id)
              ? 'Upcoming Live is unavailable'
              : 'Opening upcoming Live…'
          }
          loading={isLiveSessionId(id) && !query.isError}
        >
          <LiveAction label="Close" onPress={close} />
        </LiveNotice>
      )}
      {dialog ? (
        <GlassActionDialog
          content={dialog}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </View>
  );
}

function ScheduleForm({
  existing,
  busy,
  feedback,
  close,
  onSubmit,
}: {
  existing?: LiveSchedule;
  busy: boolean;
  feedback: string;
  close: () => void;
  onSubmit: (
    fields: LiveScheduleFields,
    profile: GroupProfileRef,
    requestId: string,
  ) => void;
}) {
  const config = useLiveConfig();
  const { active, identities, isLoading } = useActiveProfile();
  const [id, setId] = useState(existing?.hostProfile.id ?? active?.id);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [time, setTime] = useState(() =>
    existing
      ? new Date(existing.startsAt)
      : new Date(Date.now() + 60 * 60 * 1000),
  );
  const [zone, setZone] = useState(
    existing?.timezone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      'UTC',
  );
  const [audience, setAudience] = useState<LiveAudience>(
    existing?.audience ?? 'public',
  );
  const [dialog, setDialog] = useState<GlassDialogContent>();
  const [picker, setPicker] = useState<'date' | 'time'>();
  const [pickerError, setPickerError] = useState('');
  const request = useRef({ fields: '', id: '' });
  const insets = useSafeAreaInsets();
  const approved = identities.filter(identity =>
    config.data?.approvedProfiles.some(
      profile =>
        profile.id === identity.id &&
        profile.type === identityProfileType(identity),
    ),
  );
  const identity = approved.find(item => item.id === id) ?? approved[0];
  const profile =
    existing?.hostProfile ??
    (identity
      ? { id: identity.id, type: identityProfileType(identity) }
      : undefined);
  const zoneOk = knownZone(zone);
  function showPicker(mode: 'date' | 'time') {
    if (!zoneOk) return;
    setPickerError('');
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: time,
        mode,
        timeZoneName: zone,
        onValueChange: (_, value) => setTime(value),
        onError: () => setPickerError('Could not open the device picker.'),
      });
    } else setPicker(current => (current === mode ? undefined : mode));
  }
  function submit() {
    if (
      !profile ||
      !title.trim() ||
      !zoneOk ||
      time.getTime() <= Date.now() ||
      busy
    )
      return;
    const fields = {
      title: title.trim(),
      startsAt: time.toISOString(),
      timezone: zone,
      audience,
    };
    const key = JSON.stringify([fields, profile]);
    if (request.current.fields !== key)
      request.current = { fields: key, id: createGroupChatId() };
    onSubmit(fields, profile, request.current.id);
  }

  if (!existing && (!profile || !config.data?.enabled))
    return (
      <LiveNotice
        title={
          config.isLoading || isLoading
            ? 'Preparing Live…'
            : 'Live scheduling is unavailable'
        }
        loading={config.isLoading || isLoading}
      >
        <LiveAction label="Close" onPress={close} />
      </LiveNotice>
    );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
      ]}
    >
      <Text accessibilityRole="header" style={styles.heading}>
        {existing ? 'Reschedule Live' : 'Schedule Live'}
      </Text>
      <Text style={styles.text}>Title</Text>
      <TextInput
        accessibilityLabel="Live title"
        maxLength={120}
        value={title}
        onChangeText={setTitle}
        editable={!busy}
        style={styles.input}
      />
      <Text style={styles.text}>Time zone</Text>
      <TextInput
        accessibilityLabel="Time zone"
        autoCapitalize="none"
        autoCorrect={false}
        value={zone}
        onChangeText={setZone}
        placeholder="Asia/Kolkata"
        placeholderTextColor={liveColors.muted}
        editable={!busy}
        style={styles.input}
      />
      {!zoneOk ? (
        <Text style={styles.error}>
          Enter an IANA time zone such as Asia/Kolkata.
        </Text>
      ) : null}
      <Text style={styles.text}>{scheduleTime(time, zone)}</Text>
      <LiveAction
        label="Choose date"
        onPress={() => showPicker('date')}
        disabled={!zoneOk || busy}
        icon="calendar"
      />
      <LiveAction
        label="Choose time"
        onPress={() => showPicker('time')}
        disabled={!zoneOk || busy}
        icon="clock"
      />
      {picker && zoneOk ? (
        <DateTimePicker
          value={time}
          mode={picker}
          timeZoneName={zone}
          display="spinner"
          themeVariant="dark"
          onValueChange={(_, next) => setTime(next)}
        />
      ) : null}
      {!existing && identity ? (
        <LiveAction
          label={`Broadcast as ${identity.name}`}
          onPress={() =>
            setDialog({
              title: 'Broadcast as',
              buttons: [
                ...approved.map(item => ({
                  text: item.name,
                  onPress: () => setId(item.id),
                })),
                { text: 'Cancel', style: 'cancel' },
              ],
            })
          }
          disabled={busy || approved.length < 2}
        />
      ) : null}
      <LiveAction
        label={audience === 'public' ? 'Public on Knock' : 'Followers only'}
        onPress={() =>
          setDialog({
            title: 'Audience',
            buttons: [
              { text: 'Public on Knock', onPress: () => setAudience('public') },
              {
                text: 'Followers only',
                onPress: () => setAudience('followers'),
              },
              { text: 'Cancel', style: 'cancel' },
            ],
          })
        }
        disabled={busy}
      />
      {feedback || pickerError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {feedback || pickerError}
        </Text>
      ) : null}
      {time.getTime() <= Date.now() ? (
        <Text style={styles.error}>Choose a future time.</Text>
      ) : null}
      <LiveAction
        emphasis="primary"
        label={existing ? 'Save changes' : 'Schedule Live'}
        onPress={submit}
        disabled={!zoneOk || !title.trim() || time.getTime() <= Date.now()}
        busy={busy}
      />
      <LiveAction label="Close" onPress={close} disabled={busy} />
      {dialog ? (
        <GlassActionDialog
          content={dialog}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: liveColors.background },
  content: {
    width: '100%',
    maxWidth: 580,
    alignSelf: 'center',
    paddingHorizontal: 16,
    gap: 10,
  },
  heading: { color: liveColors.text, fontSize: 24, fontWeight: '800' },
  text: { color: liveColors.muted, fontSize: 16 },
  error: { color: liveColors.error, fontSize: 15 },
  input: {
    minHeight: 48,
    color: liveColors.text,
    fontSize: 16,
    backgroundColor: '#282934',
    borderRadius: 14,
    paddingHorizontal: 12,
  },
});
