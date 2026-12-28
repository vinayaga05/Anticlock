import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  socialReplyLanes,
  type SocialInboxProvider,
  type SocialInboxReplyJob,
  type SocialInboxReplyLane,
  type SocialInboxReplyOptions,
  type SocialInboxReplySubmit,
} from '@anticlock/contracts/social-inbox';
import { ApiError, apiClient } from '@/shared/api/client';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useTheme } from '@/shared/hooks/useTheme';
import { createGroupChatId } from '../groupChatClient';
import { socialInboxLostAccess, socialPlatformName } from '../socialInbox';

type Mode = SocialInboxReplyLane | 'both';
type ContactLink = { url: string; expiresAt?: string };
const labels = {
  queued: 'Queued',
  sending: 'Sending',
  sent: 'Sent',
  retrying: 'Retry scheduled',
  failed: 'Failed',
  needs_review: 'Delivery uncertain',
  canceled: 'Canceled',
} as const;
const pending = new Set(['queued', 'sending', 'retrying']);
const printableError = (cause: unknown) =>
  cause instanceof ApiError
    ? cause.message
    : 'Connection interrupted. Check your connection and try again.';

export function SocialInboxReplySheet({
  businessId,
  threadId,
  commentId,
  provider,
  active,
  close,
  onChange,
}: {
  businessId: string;
  threadId: string;
  commentId: string;
  provider: SocialInboxProvider;
  active: boolean;
  close: () => void;
  onChange: () => void;
}) {
  const theme = useTheme();
  const platform = socialPlatformName[provider];
  const path =
    '/v1/social-inbox/businesses/' +
    encodeURIComponent(businessId) +
    '/threads/' +
    encodeURIComponent(threadId);
  const query = '?commentId=' + encodeURIComponent(commentId);
  const mounted = useRef(false);
  const operation = useRef(false);
  const [options, setOptions] = useState<SocialInboxReplyOptions>();
  const [jobs, setJobs] = useState<SocialInboxReplyJob[]>([]);
  const [mode, setMode] = useState<Mode | null>(null);
  const [publicText, setPublicText] = useState('');
  const [privateText, setPrivateText] = useState('');
  const [review, setReview] = useState<SocialInboxReplySubmit>();
  const [attempted, setAttempted] = useState(false);
  const [viewJobs, setViewJobs] = useState(false);
  const [link, setLink] = useState<ContactLink>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const clearUnavailable = useCallback(() => {
    setOptions(undefined);
    setJobs([]);
    setReview(undefined);
    setAttempted(false);
    setLink(undefined);
  }, []);

  const readOptions = useCallback(async () => {
    setOptions(undefined);
    setError('');
    try {
      const result = await apiClient.get<SocialInboxReplyOptions>(
        path + '/reply-options' + query,
      );
      if (!mounted.current) return;
      setOptions(result);
      setJobs(result.jobs);
    } catch (cause) {
      if (!mounted.current) return;
      if (socialInboxLostAccess(cause)) clearUnavailable();
      setError(printableError(cause));
    }
  }, [clearUnavailable, path, query]);

  const refreshJobs = useCallback(async () => {
    try {
      const result = await apiClient.get<{ jobs: SocialInboxReplyJob[] }>(
        path + '/reply-jobs' + query,
      );
      if (mounted.current) setJobs(result.jobs);
      return result.jobs;
    } catch (cause) {
      if (mounted.current && socialInboxLostAccess(cause)) {
        clearUnavailable();
        setError(printableError(cause));
      }
      return undefined;
    }
  }, [clearUnavailable, path, query]);

  useEffect(() => {
    mounted.current = true;
    void readOptions();
    return () => {
      mounted.current = false;
    };
  }, [readOptions]);

  const activeJobs = jobs.some(job =>
    socialReplyLanes.some(lane => pending.has(job[lane]?.state ?? '')),
  );
  useEffect(() => {
    if (!active || !activeJobs) return;
    const poll = setInterval(() => {
      if (!operation.current) void refreshJobs();
    }, 4000);
    return () => clearInterval(poll);
  }, [active, activeJobs, refreshJobs]);

  const showPublic = mode === 'public' || mode === 'both';
  const showPrivate = mode === 'private' || mode === 'both';
  const valid =
    options &&
    !!mode &&
    (!showPublic ||
      (options.public.eligible &&
        publicText.trim().length > 0 &&
        publicText.length <= (options.public.maxLength ?? 1000))) &&
    (!showPrivate ||
      (options.private.eligible &&
        privateText.trim().length > 0 &&
        privateText.length <= (options.private.maxLength ?? 1000)));
  const preview = review
    ? socialReplyLanes.filter(lane =>
        lane === 'public' ? !!review.publicText : !!review.privateText,
      )
    : [];

  function beginReview() {
    if (!options || !valid) return;
    setError('');
    setStatus('');
    setReview({
      id: createGroupChatId(),
      commentId: options.commentId,
      approvalToken: options.approvalToken,
      ...(showPublic ? { publicText: publicText.trim() } : {}),
      ...(showPrivate ? { privateText: privateText.trim() } : {}),
      confirmed: true,
    });
  }

  async function run(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await action();
    } catch (cause) {
      if (!mounted.current) return;
      if (socialInboxLostAccess(cause)) clearUnavailable();
      setError(printableError(cause));
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function recordJob(job: SocialInboxReplyJob) {
    setJobs(previous => [job, ...previous.filter(item => item.id !== job.id)]);
    onChange();
  }

  function showQueued(job: SocialInboxReplyJob) {
    recordJob(job);
    setReview(undefined);
    setAttempted(false);
    setViewJobs(true);
    setPublicText('');
    setPrivateText('');
    setMode(null);
    setStatus('Reply request recorded.');
  }

  function confirm() {
    if (!review) return;
    void run(async () => {
      setAttempted(true);
      try {
        const job = await apiClient.post<SocialInboxReplyJob>(
          path + '/replies',
          review,
        );
        if (mounted.current) showQueued(job);
      } catch (cause) {
        if (!mounted.current) return;
        const recorded = (await refreshJobs())?.find(
          job => job.id === review.id,
        );
        if (!mounted.current) return;
        if (recorded) showQueued(recorded);
        else if (
          cause instanceof ApiError &&
          [400, 409, 422].includes(cause.status)
        ) {
          setReview(undefined);
          setAttempted(false);
          await readOptions();
          if (mounted.current) setError(printableError(cause));
        } else throw cause;
      }
    });
  }

  function retry(jobId: string, lane: SocialInboxReplyLane) {
    void run(async () => {
      const result = await apiClient.post<SocialInboxReplyJob>(
        path + '/replies/' + encodeURIComponent(jobId) + '/' + lane + '/retry',
        {},
      );
      if (mounted.current) {
        recordJob(result);
        setStatus(
          lane === 'public'
            ? 'Public reply queued for retry.'
            : 'Private message queued for retry.',
        );
      }
    });
  }

  function createLink() {
    void run(async () => {
      const result = await apiClient.post<ContactLink>(path + '/contact-link', {
        commentId,
      });
      if (mounted.current) setLink(result);
    });
  }

  function dismiss() {
    if (operation.current) return;
    if (review && attempted) {
      Alert.alert(
        'Reply status unavailable',
        'Check delivery history before starting another reply.',
        [
          { text: 'Stay', style: 'cancel' },
          { text: 'Close', onPress: close },
        ],
      );
    } else close();
  }

  function requestFreshOptions() {
    setReview(undefined);
    setAttempted(false);
    setViewJobs(false);
    setLink(undefined);
    void readOptions();
  }

  const cards = {
    backgroundColor: theme.colors.surfaceSecondary,
    borderColor: theme.colors.border,
  };
  const primaryText = { color: theme.colors.textPrimary };
  const headings = [theme.typography.bodyBold, primaryText];
  const detail = [
    theme.typography.bodySmall,
    { color: theme.colors.textSecondary },
  ];
  const title = review
    ? 'Review and send'
    : viewJobs
    ? 'Reply delivery'
    : 'Reply to comment';

  return (
    <Modal visible animationType="slide" onRequestClose={dismiss}>
      <ScreenContainer
        tabAware={false}
        padded={false}
        edges={['left', 'right', 'top', 'bottom']}
      >
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
            accessibilityViewIsModal
          >
            <View style={styles.heading}>
              <Text
                accessibilityRole="header"
                style={[theme.typography.section, primaryText]}
              >
                {title}
              </Text>
              <Button
                title="Close"
                variant="ghost"
                disabled={busy}
                onPress={dismiss}
              />
            </View>
            {error ? (
              <Text
                accessibilityRole="alert"
                style={{ color: theme.colors.error }}
              >
                {error}
              </Text>
            ) : null}
            {status ? (
              <Text accessibilityLiveRegion="polite" style={detail}>
                {status}
              </Text>
            ) : null}
            {!options ? (
              error ? (
                <Button
                  title="Reload options"
                  variant="secondary"
                  onPress={requestFreshOptions}
                />
              ) : (
                <Text accessibilityLiveRegion="polite" style={detail}>
                  Checking reply routes…
                </Text>
              )
            ) : (
              <>
                <View style={[styles.card, cards]}>
                  <Text style={headings}>
                    {options.original.authorName || 'Social platform user'}
                  </Text>
                  <Text selectable numberOfLines={3} style={[theme.typography.body, primaryText]}>
                    {options.original.text}
                  </Text>
                </View>
                {review ? (
                  <>
                    {preview.map(lane => (
                      <View key={lane} style={[styles.card, cards]}>
                        <Text style={headings}>
                          {lane === 'public'
                            ? 'Public on ' + platform
                            : 'Private in Knock'}
                        </Text>
                        {options[lane].sender ? (
                          <Text style={detail}>
                            From {options[lane].sender}
                          </Text>
                        ) : null}
                        {lane === 'private' && options.private.recipient ? (
                          <Text style={detail}>
                            To {options.private.recipient}
                          </Text>
                        ) : null}
                        <Text
                          selectable
                          style={[theme.typography.body, primaryText]}
                        >
                          {lane === 'public'
                            ? review.publicText
                            : review.privateText}
                        </Text>
                      </View>
                    ))}
                    <Button
                      title={
                        attempted
                          ? 'Retry confirmation'
                          : preview.length === 2
                          ? 'Send both'
                          : preview[0] === 'public'
                          ? 'Send public reply'
                          : 'Send in Knock'
                      }
                      onPress={confirm}
                      loading={busy}
                    />
                    {!attempted ? (
                      <Button
                        title="Edit messages"
                        variant="ghost"
                        disabled={busy}
                        onPress={() => setReview(undefined)}
                      />
                    ) : null}
                  </>
                ) : viewJobs ? (
                  <Button
                    title="Write another reply"
                    variant="ghost"
                    disabled={busy}
                    onPress={requestFreshOptions}
                  />
                ) : (
                  <>
                    <Text accessibilityRole="header" style={headings}>
                      Where to reply
                    </Text>
                    {(
                      [
                        ['public', 'Public on ' + platform],
                        ['private', 'Private in Knock'],
                        ['both', 'Send both'],
                      ] as const
                    ).map(([route, label]) => {
                      const disabled =
                        busy ||
                        (route === 'both'
                          ? !options.public.eligible ||
                            !options.private.eligible
                          : !options[route].eligible);
                      return (
                        <Pressable
                          key={route}
                          accessibilityRole="radio"
                          accessibilityState={{
                            checked: mode === route,
                            disabled,
                          }}
                          disabled={disabled}
                          onPress={() => setMode(route)}
                          style={[
                            styles.route,
                            cards,
                            mode === route && {
                              borderColor: theme.colors.primary,
                            },
                          ]}
                        >
                          <AppIcon
                            name={route === 'private' ? 'lock' : route === 'both' ? 'messages' : 'globe'}
                            color={disabled ? theme.colors.textSecondary : theme.colors.primary}
                            size={18}
                          />
                          <Text style={[styles.routeLabel, ...(disabled ? detail : headings)]}>
                            {label}
                          </Text>
                          <AppIcon
                            name={mode === route ? 'check-circle' : 'chevron-right'}
                            color={mode === route ? theme.colors.primary : theme.colors.textSecondary}
                            size={16}
                          />
                        </Pressable>
                      );
                    })}
                    {!options.public.eligible && options.public.reason ? (
                      <Text style={detail}>
                        Public reply · {options.public.reason}
                      </Text>
                    ) : null}
                    {!options.private.eligible && options.private.reason ? (
                      <Text style={detail}>
                        Private message · {options.private.reason}
                      </Text>
                    ) : null}
                    {showPublic && options.public.eligible ? (
                      <View>
                        <Text style={headings}>Public reply on {platform}</Text>
                        <TextInput
                          accessibilityLabel={'Public reply on ' + platform}
                          style={[styles.input, cards, primaryText]}
                          multiline
                          maxLength={options.public.maxLength ?? 1000}
                          onChangeText={setPublicText}
                          value={publicText}
                        />
                        <Text style={detail}>
                          Visible to anyone who can view this post.
                        </Text>
                      </View>
                    ) : null}
                    {showPrivate && options.private.eligible ? (
                      <View>
                        <Text style={headings}>Private Knock message</Text>
                        <TextInput
                          accessibilityLabel="Private Knock message"
                          style={[styles.input, cards, primaryText]}
                          multiline
                          maxLength={options.private.maxLength ?? 1000}
                          onChangeText={setPrivateText}
                          value={privateText}
                        />
                      </View>
                    ) : null}
                    <Button
                      title="Review reply"
                      disabled={!valid || busy}
                      onPress={beginReview}
                    />
                    {options.canCreateContactLink ? (
                      <>
                        <Button
                          title="Create Knock contact link"
                          variant="ghost"
                          disabled={busy}
                          onPress={createLink}
                        />
                        {link ? (
                          <View style={[styles.card, cards]}>
                            <Text style={detail}>
                              This link lets the commenter continue in Knock.
                            </Text>
                            {link.expiresAt ? (
                              <Text style={detail}>
                                Expires{' '}
                                {new Date(link.expiresAt).toLocaleString()}
                              </Text>
                            ) : null}
                            <Text selectable style={detail}>
                              {link.url}
                            </Text>
                            <Button
                              title="Copy contact link"
                              variant="secondary"
                              onPress={() => {
                                Clipboard.setString(link.url);
                                setStatus('Contact link copied.');
                              }}
                            />
                          </View>
                        ) : null}
                      </>
                    ) : null}
                  </>
                )}
                {jobs.length ? (
                  <View style={styles.jobs}>
                    <View style={styles.heading}>
                      <Text accessibilityRole="header" style={headings}>
                        Delivery history
                      </Text>
                      <Button
                        title="Refresh status"
                        variant="ghost"
                        disabled={busy}
                        onPress={() => void refreshJobs()}
                      />
                    </View>
                    {jobs.map(job => (
                      <View key={job.id} style={styles.job}>
                        {socialReplyLanes.map(lane => {
                          const delivery = job[lane];
                          if (!delivery) return null;
                          return (
                            <View key={lane} style={[styles.card, cards]}>
                              <Text style={headings}>
                                {lane === 'public'
                                  ? 'Public reply on ' + platform
                                  : 'Private Knock message'}
                              </Text>
                              <Text
                                accessibilityLiveRegion="polite"
                                style={detail}
                              >
                                {labels[delivery.state]}
                              </Text>
                              {delivery.message ? (
                                <Text style={detail}>{delivery.message}</Text>
                              ) : null}
                              {delivery.state === 'needs_review' ? (
                                <Text style={detail}>
                                  Check the destination before sending another
                                  reply.
                                </Text>
                              ) : null}
                              {delivery.canRetry &&
                              delivery.state !== 'needs_review' &&
                              delivery.state !== 'sent' ? (
                                <Button
                                  title={
                                    lane === 'public'
                                      ? 'Retry public reply'
                                      : 'Retry private message'
                                  }
                                  variant="secondary"
                                  disabled={busy || !!review}
                                  onPress={() => retry(job.id, lane)}
                                />
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    ))}
                  </View>
                ) : null}
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </ScreenContainer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  heading: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  card: {
    padding: 12,
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  route: {
    paddingHorizontal: 12,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
  },
  routeLabel: { flex: 1, minWidth: 0 },
  input: {
    minHeight: 80,
    textAlignVertical: 'top',
    padding: 10,
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 16,
  },
  jobs: { gap: 8 },
  job: { gap: 4, marginBottom: 8 },
});
