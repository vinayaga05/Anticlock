import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { AppHeader } from '@/shared/components/AppHeader';
import { Button } from '@/shared/components/Button';
import { PostingAsCard } from '@/shared/publishing/PostingAsCard';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import { storage } from '@/shared/services/storage';
import { apiRequest } from '@/shared/api/client';
import {
  uploadContentMedia,
  usePublishContentMutation,
} from '@/shared/api/publishingHooks';
import {
  createCoverUploadFile,
  pickClipCover,
  pickClipVideo,
  createVideoUploadFile,
  type PickedClipVideo,
  type PickedClipCover,
} from '@/features/reels/media/clipMediaPicker';

type NewsDraft = {
  headline: string;
  content: string;
  publisherId?: string;
  draftId?: string;
  photo?: PickedClipCover;
  video?: PickedClipVideo;
  mediaId?: string;
};
function readDraft(key: string): NewsDraft {
  try {
    return (
      JSON.parse(storage.getString(key) ?? 'null') ?? {
        headline: '',
        content: '',
      }
    );
  } catch {
    return { headline: '', content: '' };
  }
}

export function CreateNewsScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const key = `news.draft.${user?.id}`;
  const [draft, setDraft] = useState<NewsDraft>(() => readDraft(key));
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const completed = useRef(false);
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);
  const profiles = useActiveProfile();
  const identity = draft.publisherId
    ? profiles.identities.find(item => item.id === draft.publisherId) ?? null
    : profiles.active;
  const eligible = Boolean(identity && identity.role !== 'analyst');
  const publish = usePublishContentMutation();
  useEffect(() => {
    if (!completed.current) storage.set(key, JSON.stringify(draft));
  }, [draft, key]);
  const patch = (values: Partial<NewsDraft>) =>
    setDraft(old => ({
      ...old,
      publisherId: old.publisherId ?? identity?.id,
      ...values,
    }));

  async function submit() {
    if (lock.current || completed.current) return;
    setAttempted(true);
    if (!eligible || !identity) {
      setError('Choose a profile you can publish from.');
      return;
    }
    if (!draft.headline.trim() || !draft.content.trim()) {
      setError('Add a headline and news content.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    let next = { ...draft, publisherId: identity.id };
    // Persist every completed step so retries use the same draft and media.
    const save = (values: Partial<NewsDraft>) => {
      next = { ...next, ...values };
      storage.set(key, JSON.stringify(next));
      setDraft(next);
    };
    try {
      if (!next.draftId) {
        const result = await apiRequest<{ draft: { id: string } }>(
          '/v1/content/drafts',
          {
            method: 'POST',
            body: JSON.stringify({
              contentType: 'news',
              publisherProfileId: identity.id,
              publisherProfileType: identityProfileType(identity),
              visibility: 'public',
              metadata: {
                headline: next.headline.trim(),
                caption: next.content.trim(),
                mediaType: next.video ? 'video' : next.photo ? 'image' : 'text',
              },
            }),
          },
        );
        save({ draftId: result.draft.id });
      }
      if ((next.photo || next.video) && !next.mediaId) {
        const mediaId = await uploadContentMedia(
          identity,
          next.video
            ? await createVideoUploadFile(next.video)
            : await createCoverUploadFile(next.photo!),
          'public',
          next.draftId,
        );
        save({ mediaId });
      }
      const result = await publish.mutateAsync({
        format: 'news',
        headline: next.headline.trim(),
        caption: next.content.trim(),
        mediaType: next.mediaId ? (next.video ? 'video' : 'image') : 'text',
        mediaIds: next.mediaId ? [next.mediaId] : [],
        visibility: 'public',
        identity,
        draftId: next.draftId,
      });
      const status = result?.post.contentStatus;
      if (status !== 'published' && status !== 'pending_review')
        throw new Error('Submission was not confirmed. Please try again.');
      completed.current = true;
      storage.remove(key);
      navigation.popTo('Main', {
        screen: 'Community',
        params: {
          exploreFilter: 'news',
          newsSubmissionStatus: status,
          submissionId: result!.post.id,
        },
      });
      Alert.alert(
        status === 'published' ? 'News published' : 'Submitted for review',
        status === 'published'
          ? 'Your news post is now published.'
          : 'Your news post will appear after approval.',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not submit news. Your draft has been kept.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const input = {
    color: theme.colors.textPrimary,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderRadius: theme.radius.md,
    padding: 12,
    fontSize: 16,
  };
  return (
    <ScreenContainer
      scrollable
      tabAware={false}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <AppHeader
        title="Add News"
        showBrand={false}
        showActions={false}
        onBack={() => navigation.goBack()}
      />
      <PostingAsCard
        identities={profiles.identities.filter(item => item.role !== 'analyst')}
        identity={identity}
        isLoading={profiles.isLoading}
        disabled={busy || Boolean(draft.draftId)}
        onSelect={id => patch({ publisherId: id })}
      />
      <Text style={{ color: theme.colors.textSecondary }}>
        News follows Knock's publishing and approval rules.
      </Text>
      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.textPrimary }}>
          Headline (required)
        </Text>
        <TextInput
          accessibilityLabel="Headline"
          value={draft.headline}
          editable={!busy}
          maxLength={200}
          onChangeText={headline => patch({ headline })}
          style={input}
        />
        {attempted && !draft.headline.trim() ? (
          <Text
            accessibilityRole="alert"
            style={{ color: theme.colors.textPrimary }}
          >
            Headline is required.
          </Text>
        ) : null}
      </View>
      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.textPrimary }}>
          News content (required)
        </Text>
        <TextInput
          accessibilityLabel="News content"
          value={draft.content}
          editable={!busy}
          maxLength={2200}
          multiline
          onChangeText={content => patch({ content })}
          style={[input, { minHeight: 180, textAlignVertical: 'top' }]}
        />
        {attempted && !draft.content.trim() ? (
          <Text
            accessibilityRole="alert"
            style={{ color: theme.colors.textPrimary }}
          >
            News content is required.
          </Text>
        ) : null}
      </View>
      {draft.photo ? (
        <Image
          source={
            typeof draft.photo.previewSource === 'string'
              ? { uri: draft.photo.previewSource }
              : draft.photo.previewSource
          }
          style={{ width: '100%', height: 180 }}
          accessibilityLabel="News attachment"
        />
      ) : null}
      <Button
        title={draft.photo ? 'Change image' : 'Attach image (optional)'}
        variant="secondary"
        disabled={busy}
        onPress={async () => {
          try {
            const photo = await pickClipCover();
            if (photo) patch({ photo, video: undefined, mediaId: undefined });
          } catch (err) {
            setError(
              err instanceof Error ? err.message : 'Could not select image.',
            );
          }
        }}
      />
      {draft.video ? (
        <Text style={{ color: theme.colors.textPrimary }}>
          Video: {draft.video.filename}
        </Text>
      ) : null}
      <Button
        title="Attach video (optional)"
        variant="secondary"
        disabled={busy}
        onPress={async () => {
          try {
            const video = await pickClipVideo();
            if (video) patch({ video, photo: undefined, mediaId: undefined });
          } catch (err) {
            setError(
              err instanceof Error ? err.message : 'Could not select video.',
            );
          }
        }}
      />
      {draft.photo || draft.video ? (
        <Button
          title="Remove attachment"
          variant="secondary"
          disabled={busy}
          onPress={() =>
            patch({ photo: undefined, video: undefined, mediaId: undefined })
          }
        />
      ) : null}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: theme.colors.textPrimary }}
        >
          {error} Your draft has been kept.
        </Text>
      ) : null}
      {!profiles.isLoading && !eligible ? (
        <Text style={{ color: theme.colors.textSecondary }}>
          This profile cannot publish news.
        </Text>
      ) : null}
      <Button
        title={busy ? 'Submitting…' : 'Submit news'}
        disabled={busy || !eligible}
        onPress={submit}
      />
    </ScreenContainer>
  );
}
