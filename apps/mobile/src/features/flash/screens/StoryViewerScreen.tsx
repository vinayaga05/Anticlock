import React, {
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  Keyboard,
  Dimensions,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  RouteProp,
  useIsFocused,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { MediaGestureBoundary } from '@/shared/components/MediaGestureBoundary';
import { PinchZoomMedia } from '@/shared/components/PinchZoomMedia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  runOnJS,
  SlideInDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useQueryClient } from '@tanstack/react-query';
import { VideoPlayer } from '@/features/video/components/VideoPlayer';
import { AppIcon } from '@/shared/components/AppIcon';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { glassTokens } from '@/shared/theme/glassTokens';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useStoryStore } from '@/shared/data/flash/storyStore';
import {
  storyTimeLabel,
  type StoryItem,
  type UserStory,
} from '@/shared/data/flash/storyTypes';
import { RootStackParamList } from '@/shared/navigation/types';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useStreamChat } from '@/shared/providers/StreamChatProvider';
import { createOrGetChannel } from '@/shared/api/messagesClient';
import { setContentPostLike } from '@/shared/api/contentEngagement';
import { deleteContentClip } from '@/shared/api/hooks';
import {
  contentQueryKeys,
  storyTrayQueryKey,
} from '@/shared/publishing/contentQueryKeys';
import { useStoriesQuery } from '@/shared/api/storyHooks';
import { isApiEnabled } from '@/shared/api/config';
import { useFlashPostViews } from '../hooks/useFlashPostViews';
import { measureStoryTrayAnchor } from '../components/storyTrayAnchors';
import {
  MEDIA_VIEWER_TRANSITION,
  minimizingMediaStyle,
  shouldDismissMediaViewer,
} from '@/shared/components/mediaViewerMotion';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const AnimatedKeyboardView =
  Animated.createAnimatedComponent(KeyboardAvoidingView);
const QUICK_EMOJIS = ['😍', '😂', '😮', '😢', '🙏', '👏', '🎉', '💯'];

function StoryProgress({
  count,
  activeIndex,
  progress,
}: {
  count: number;
  activeIndex: number;
  progress: number;
}) {
  return (
    <View style={styles.progressRow}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={styles.progressTrack}>
          <View
            testID={`story-progress-${i}`}
            style={[
              styles.progressFill,
              {
                width:
                  i < activeIndex
                    ? '100%'
                    : i === activeIndex
                    ? `${Math.min(progress, 1) * 100}%`
                    : '0%',
              },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

function StoryMedia({
  item,
  paused,
  onProgress,
  onComplete,
  onBuffering,
  onError,
}: {
  item: StoryItem;
  paused: boolean;
  onProgress: (seconds: number, duration: number) => void;
  onComplete: () => void;
  onBuffering: (buffering: boolean) => void;
  onError: () => void;
}) {
  const style = item.storyStyle;
  const [canvas, setCanvas] = useState({ width: SCREEN_W, height: SCREEN_H });
  return (
    <View
      testID="story-media"
      style={StyleSheet.absoluteFill}
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) setCanvas({ width, height });
      }}
    >
      {item.type === 'text' ? (
        <View
          style={[
            styles.textStory,
            {
              backgroundColor:
                style?.backgroundColor ?? item.backgroundColor ?? '#0F766E',
            },
          ]}
        />
      ) : item.type === 'video' && item.mediaUrl ? (
        <VideoPlayer
          key={item.id}
          uri={item.mediaUrl}
          resizeMode="contain"
          alignNearFullHeightVideoToBottom
          muted={false}
          paused={paused}
          poster={item.posterUrl}
          onPlaybackProgress={onProgress}
          onPlaybackComplete={onComplete}
          onBufferingChange={onBuffering}
          onPlaybackError={onError}
        />
      ) : item.mediaUrl ? (
        <Image
          source={
            typeof item.mediaUrl === 'number'
              ? item.mediaUrl
              : { uri: String(item.mediaUrl) }
          }
          style={styles.media}
          resizeMode="cover"
        />
      ) : (
        <View style={[styles.media, { backgroundColor: '#111' }]} />
      )}
      {item.textContent ? (
        <View
          testID="story-caption-position"
          style={{
            position: 'absolute',
            width: canvas.width * 0.8,
            left: canvas.width * (style?.textX ?? 0.5) - canvas.width * 0.4,
            top: canvas.height * (style?.textY ?? 0.35),
            padding: 8,
          }}
        >
          <Text
            testID="story-caption"
            style={[
              styles.textStoryContent,
              {
                color: style?.textColor ?? '#fff',
                fontSize: 28 * (style?.textScale ?? 1),
                lineHeight: 36 * (style?.textScale ?? 1),
              },
            ]}
          >
            {item.textContent}
          </Text>
        </View>
      ) : null}
      {style?.sticker ? (
        <Text
          style={[
            styles.sticker,
            { left: canvas.width * 0.5 - 32, top: canvas.height * 0.68 },
          ]}
        >
          {style.sticker}
        </Text>
      ) : null}
      {item.locationName ? (
        <Text style={styles.location}>⌖ {item.locationName}</Text>
      ) : null}
    </View>
  );
}

export function StoryViewerScreen() {
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'StoryViewer'>>();
  const focused = useIsFocused();
  const { width, height } = useWindowDimensions();
  const { trayAnchor } = route.params;
  const openness = useSharedValue(trayAnchor ? 0 : 1);
  const motionAnchor = useSharedValue(trayAnchor);
  const drag = useSharedValue(0);
  const gestureAxis = useSharedValue<'none' | 'horizontal' | 'vertical'>(
    'none',
  );
  const closing = useSharedValue(false);
  const [dragging, setDragging] = useState(false);
  const [minimizing, setMinimizing] = useState(false);
  const [showAuthor, setShowAuthor] = useState(false);
  const [sentEmoji, setSentEmoji] = useState('');
  const replyInput = useRef<TextInput>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const queryClient = useQueryClient();
  const { active } = useActiveProfile();
  const viewer = active
    ? { id: active.id, type: identityProfileType(active) }
    : null;
  const { client, isReady: chatReady } = useStreamChat();
  const stories = useStoryStore(s => s.stories);
  const getAllTrayEntries = useStoryStore(s => s.getAllTrayEntries);
  const markItemViewed = useStoryStore(s => s.markItemViewed);
  const viewedByAuthor = useStoryStore(s => s.viewedByAuthor);
  const setApiStories = useStoryStore(s => s.setApiStories);
  const removeStoryItem = useStoryStore(s => s.removeStoryItem);
  const { data: apiStories } = useStoriesQuery(viewer);
  useEffect(() => {
    if (isApiEnabled && apiStories) setApiStories(apiStories);
  }, [apiStories, setApiStories]);

  // Viewing an item changes unread ranking. Keep the open sequence stable.
  const [authorOrder, setAuthorOrder] = useState(() =>
    getAllTrayEntries()
      .filter(e => e.hasActiveStory)
      .map(e => e.authorId),
  );
  const [authorId, setAuthorId] = useState(route.params.authorId);
  const [itemIndex, setItemIndex] = useState(() => {
    const initial = stories.find(
      candidate => candidate.authorId === route.params.authorId,
    );
    const viewed = viewedByAuthor[route.params.authorId] ?? [];
    const firstUnread =
      initial?.items.findIndex(candidate => !viewed.includes(candidate.id)) ??
      0;
    return Math.max(0, firstUnread);
  });
  const [progress, setProgress] = useState(0);
  const [held, setHeld] = useState(false);
  const [replyFocused, setReplyFocused] = useState(false);
  const [working, setWorking] = useState(false);
  const [reply, setReply] = useState('');
  const [reaction, setReaction] = useState<{ key: string; liked: boolean }>();
  const [reactionError, setReactionError] = useState<{
    key: string;
    message: string;
  }>();
  const [reacting, setReacting] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState === 'active',
  );
  const elapsedRef = useRef(0);
  const dismissedRef = useRef(false);
  const holdRef = useRef(false);
  const sendingRef = useRef(false);
  const reactingRef = useRef(false);
  const paused =
    held ||
    dragging ||
    minimizing ||
    replyFocused ||
    showAuthor ||
    working ||
    !focused ||
    !appActive;
  const playbackPaused = useRef(paused);
  playbackPaused.current = paused;
  const story = useMemo(
    () => stories.find(s => s.authorId === authorId),
    [stories, authorId],
  );
  const items = useMemo(
    () => story?.items.filter(i => Date.parse(i.expiresAt) > Date.now()) ?? [],
    [story],
  );
  const item = items[itemIndex];
  const reactionKey =
    item && viewer ? `${viewer.type}:${viewer.id}:${item.id}` : undefined;
  const confirmedItem = apiStories
    ?.find(candidate => candidate.authorId === authorId)
    ?.items.find(candidate => candidate.id === item?.id);
  const liked =
    reaction && reaction.key === reactionKey
      ? reaction.liked
      : (confirmedItem ?? item)?.viewerHasLiked === true;
  const hasReply = Boolean(reply.trim());
  const own =
    item?.viewerCanManage === true ||
    (viewer?.id === story?.author.id &&
      viewer?.type === (story?.author.profileType ?? 'personal'));
  const reportStoryView = useFlashPostViews(viewer, 'story');
  const visibleStoryId = !own && !paused && !buffering && !mediaFailed &&
    story?.source === 'api' ? item?.id : undefined;
  useLayoutEffect(() => {
    reportStoryView(visibleStoryId ? [visibleStoryId] : []);
  }, [reportStoryView, visibleStoryId]);
  const durationMs = Math.max(1000, item?.durationMs ?? 5000);
  useEffect(() => {
    if (!authorOrder.length && stories.length)
      setAuthorOrder(
        getAllTrayEntries()
          .filter(e => e.hasActiveStory)
          .map(e => e.authorId),
      );
  }, [authorOrder.length, getAllTrayEntries, stories]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state =>
      setAppActive(state === 'active'),
    );
    return () => listener.remove();
  }, []);
  const exitViewer = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.reset({
        index: 0,
        routes: [{ name: 'Main', params: { screen: 'Flash' } }],
      });
    }
  }, [navigation]);
  useEffect(() => {
    openness.value = withTiming(1, MEDIA_VIEWER_TRANSITION);
    return () => clearTimeout(feedbackTimer.current);
  }, [openness]);
  const dismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    playbackPaused.current = true;
    closing.value = true;
    Keyboard.dismiss();
    setMinimizing(true);
    const minimize = (anchor?: typeof trayAnchor) => {
      motionAnchor.value = anchor;
      openness.value = withTiming(0, MEDIA_VIEWER_TRANSITION, finished => {
        if (finished) runOnJS(exitViewer)();
      });
    };
    if (trayAnchor) measureStoryTrayAnchor(authorId, minimize);
    else minimize();
  }, [authorId, closing, exitViewer, motionAnchor, openness, trayAnchor]);
  useEffect(() => {
    if (!focused) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showAuthor) setShowAuthor(false);
      else dismiss();
      return true;
    });
    return () => back.remove();
  }, [dismiss, focused, showAuthor]);
  const viewerMotion = useAnimatedStyle(() => {
    return minimizingMediaStyle(
      openness.value,
      drag.value,
      width,
      height,
      motionAnchor.value,
    );
  });
  const selectAuthor = useCallback(
    (id: string, last = false) => {
      const next = stories.find(s => s.authorId === id);
      if (!next) return;
      const count = next.items.filter(
        i => Date.parse(i.expiresAt) > Date.now(),
      ).length;
      if (!count) return;
      setAuthorId(id);
      setItemIndex(last ? count - 1 : 0);
      setReply('');
      setReplyFocused(false);
    },
    [stories],
  );
  const nextAuthor = useCallback(() => {
    const index = authorOrder.indexOf(authorId);
    const next = authorOrder
      .slice(index + 1)
      .find(id =>
        stories.some(
          s =>
            s.authorId === id &&
            s.items.some(i => Date.parse(i.expiresAt) > Date.now()),
        ),
      );
    if (next) selectAuthor(next);
    else dismiss();
  }, [authorId, authorOrder, dismiss, selectAuthor, stories]);
  const previousAuthor = useCallback(() => {
    const index = authorOrder.indexOf(authorId);
    const previous = authorOrder
      .slice(0, index)
      .reverse()
      .find(id =>
        stories.some(
          s =>
            s.authorId === id &&
            s.items.some(i => Date.parse(i.expiresAt) > Date.now()),
        ),
      );
    if (previous) selectAuthor(previous);
  }, [authorId, authorOrder, selectAuthor, stories]);
  const goNextItem = useCallback(() => {
    if (itemIndex < items.length - 1) setItemIndex(i => i + 1);
    else nextAuthor();
  }, [itemIndex, items.length, nextAuthor]);
  const goPrevItem = useCallback(() => {
    if (itemIndex > 0) setItemIndex(i => i - 1);
    else {
      const previous = authorOrder[authorOrder.indexOf(authorId) - 1];
      if (previous) selectAuthor(previous, true);
    }
  }, [authorId, authorOrder, itemIndex, selectAuthor]);
  useEffect(() => {
    elapsedRef.current = 0;
    setProgress(0);
    setMediaFailed(false);
    setBuffering(false);
  }, [item?.id]);
  useEffect(() => {
    if (item && story) markItemViewed(story.authorId, item.id);
  }, [item, markItemViewed, story]);
  useEffect(() => {
    if (!item || paused || buffering || (item.type === 'video' && !mediaFailed))
      return;
    let tickAt = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      elapsedRef.current += now - tickAt;
      tickAt = now;
      const value = elapsedRef.current / durationMs;
      setProgress(value);
      if (value >= 1 && !playbackPaused.current) {
        clearInterval(timer);
        goNextItem();
      }
    }, 50);
    return () => clearInterval(timer);
  }, [durationMs, goNextItem, item, paused, buffering, mediaFailed]);
  const onPlaybackProgress = useCallback(
    (seconds: number, duration: number) => {
      if (duration > 0) setProgress(seconds / duration);
    },
    [],
  );
  const panGesture = useMemo(() => Gesture.Pan()
    .enabled(!replyFocused && !showAuthor && !minimizing && !working)
    .minDistance(12)
    .onStart(event => {
      if (closing.value) return;
      gestureAxis.value =
        Math.abs(event.translationY) > Math.abs(event.translationX)
          ? 'vertical'
          : 'horizontal';
      if (gestureAxis.value === 'vertical') runOnJS(setDragging)(true);
    })
    .onUpdate(event => {
      if (!closing.value && gestureAxis.value === 'vertical') {
        drag.value = Math.max(0, event.translationY);
      }
    })
    .onEnd((event, success) => {
      if (!success || closing.value) return;
      if (gestureAxis.value === 'vertical') {
        if (shouldDismissMediaViewer(event.translationY, event.velocityY)) {
          closing.value = true;
          runOnJS(dismiss)();
        }
      } else if (gestureAxis.value === 'horizontal') {
        if (event.translationX < -80) runOnJS(nextAuthor)();
        else if (event.translationX > 80) runOnJS(previousAuthor)();
      }
    })
    .onFinalize(() => {
      gestureAxis.value = 'none';
      if (!closing.value) {
        drag.value = withTiming(0, MEDIA_VIEWER_TRANSITION);
        runOnJS(setDragging)(false);
      }
    }), [closing, dismiss, drag, gestureAxis, minimizing, nextAuthor, previousAuthor, replyFocused, showAuthor, working]);
  const openAuthorConversation = async (text?: string, emoji = false) => {
    if (
      !story ||
      !item ||
      own ||
      !viewer ||
      !client ||
      !chatReady ||
      sendingRef.current
    )
      return;
    sendingRef.current = true;
    setWorking(true);
    try {
      const result = await createOrGetChannel(
        { id: story.author.id, type: story.author.profileType ?? 'personal' },
        viewer,
      );
      if (text) {
        const channel = client.channel('messaging', result.channelId);
        await channel.watch();
        await channel.sendMessage({
          text: emoji
            ? `Reacted to your story: ${text}`
            : `Replied to your story: ${text}`,
        });
      }
      if (emoji) {
        Keyboard.dismiss();
        setReplyFocused(false);
        setSentEmoji(text ?? '');
        clearTimeout(feedbackTimer.current);
        feedbackTimer.current = setTimeout(() => setSentEmoji(''), 1400);
        return;
      }
      Keyboard.dismiss();
      setReply('');
      setShowAuthor(false);
      navigation.navigate('Thread', {
        conversationId: result.channelId,
        channelId: result.channelId,
        profile: result.profile,
      });
    } catch (error) {
      Alert.alert(
        text ? 'Couldn’t send reply' : 'Couldn’t open chat',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      sendingRef.current = false;
      setWorking(false);
    }
  };
  const sendReply = () => {
    if (hasReply) return openAuthorConversation(reply.trim());
  };
  const toggleLike = async () => {
    if (!item || !viewer || !reactionKey || working || reactingRef.current)
      return;
    const queryKey = storyTrayQueryKey(isApiEnabled, viewer);
    reactingRef.current = true;
    setReacting(true);
    setReactionError(undefined);
    setReaction({ key: reactionKey, liked: !liked });
    try {
      const result = await setContentPostLike(item.id, !liked, viewer);
      if (!result) throw new Error('Reaction could not be saved');
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<UserStory[]>(queryKey, cachedStories =>
        cachedStories?.map(entry =>
          entry.authorId !== authorId
            ? entry
            : {
                ...entry,
                items: entry.items.map(candidate =>
                  candidate.id === item.id
                    ? { ...candidate, viewerHasLiked: result.liked }
                    : candidate,
                ),
              },
        ),
      );
    } catch {
      setReactionError({
        key: reactionKey,
        message: 'Couldn’t update your story reaction.',
      });
    } finally {
      reactingRef.current = false;
      setReaction(undefined);
      setReacting(false);
    }
  };
  const shareStory = async () => {
    if (!story) return;
    setWorking(true);
    try {
      await Share.share({
        message: `${
          story.author.name
        } on Knock: anticlock://story/${encodeURIComponent(story.authorId)}`,
      });
    } catch {
      Alert.alert('Couldn’t share story', 'Please try again.');
    } finally {
      setWorking(false);
    }
  };
  const deleteStory = () => {
    if (!item || !own || working) return;
    setWorking(true);
    Alert.alert(
      'Delete this story?',
      'It will no longer be visible to your audience.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => setWorking(false) },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteContentClip(item.id);
              removeStoryItem(item.id);
              await queryClient.invalidateQueries({
                queryKey: contentQueryKeys.storyTray,
              });
              dismiss();
            } catch {
              Alert.alert('Couldn’t delete story', 'Please try again.');
            } finally {
              setWorking(false);
            }
          },
        },
      ],
      { cancelable: true, onDismiss: () => setWorking(false) },
    );
  };
  if (!story || !item)
    return (
      <Animated.View
        style={[styles.root, styles.center, styles.clipped, viewerMotion]}
      >
        <Text style={styles.emptyText}>Story unavailable</Text>
        <PressableScale onPress={dismiss}>
          <Text style={styles.emptyLink}>Close</Text>
        </PressableScale>
      </Animated.View>
    );
  return (
    <GestureDetector gesture={panGesture}>
      <AnimatedKeyboardView
        style={[styles.root, styles.clipped, viewerMotion]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <MediaGestureBoundary gesture={panGesture}>
          <PinchZoomMedia
            mediaKey={item.id}
            enabled={item.type !== 'text' && !showAuthor && !minimizing && !replyFocused}
            overlay={
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous story item"
                  style={[
                    styles.tapLeft,
                    { top: insets.top + 82, bottom: insets.bottom + 78 },
                  ]}
                  onPress={() => {
                    if (!holdRef.current) goPrevItem();
                  }}
                  onPressIn={() => {
                    holdRef.current = false;
                    setHeld(true);
                  }}
                  onLongPress={() => {
                    holdRef.current = true;
                  }}
                  onPressOut={() => setHeld(false)}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next story item"
                  style={[
                    styles.tapRight,
                    { top: insets.top + 82, bottom: insets.bottom + 78 },
                  ]}
                  onPress={() => {
                    if (!holdRef.current) goNextItem();
                  }}
                  onPressIn={() => {
                    holdRef.current = false;
                    setHeld(true);
                  }}
                  onLongPress={() => {
                    holdRef.current = true;
                  }}
                  onPressOut={() => setHeld(false)}
                />
              </>
            }
          >
            <StoryMedia
              item={item}
              paused={paused}
              onProgress={onPlaybackProgress}
              onComplete={() => {
                if (!playbackPaused.current) goNextItem();
              }}
              onBuffering={setBuffering}
              onError={() => setMediaFailed(true)}
            />
          </PinchZoomMedia>
        </MediaGestureBoundary>
        <View
          style={[styles.topFade, { height: insets.top + 120 }]}
          pointerEvents="none"
        >
          <Svg
            width={SCREEN_W}
            height={insets.top + 120}
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <LinearGradient id="storyTop" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#000" stopOpacity={0.75} />
                <Stop offset="0.68" stopColor="#000" stopOpacity={0.5} />
                <Stop offset="1" stopColor="#000" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect
              width={SCREEN_W}
              height={insets.top + 120}
              fill="url(#storyTop)"
            />
          </Svg>
        </View>
        <View
          style={[styles.bottomFade, { height: insets.bottom + 140 }]}
          pointerEvents="none"
        >
          <Svg
            width={SCREEN_W}
            height={insets.bottom + 140}
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <LinearGradient id="storyBottom" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#000" stopOpacity={0} />
                <Stop offset="0.54" stopColor="#000" stopOpacity={0.52} />
                <Stop offset="1" stopColor="#000" stopOpacity={0.78} />
              </LinearGradient>
            </Defs>
            <Rect
              width={SCREEN_W}
              height={insets.bottom + 140}
              fill="url(#storyBottom)"
            />
          </Svg>
        </View>
        <View style={[styles.chrome, { paddingTop: insets.top + 8 }]}>
          <StoryProgress
            count={items.length}
            activeIndex={itemIndex}
            progress={progress}
          />
          <View style={styles.headerRow}>
            <PressableScale
              accessibilityLabel={`Open ${story.author.name} story profile`}
              onPress={() => {
                Keyboard.dismiss();
                setShowAuthor(true);
              }}
              style={styles.headerLeft}
            >
              <Image
                source={{ uri: story.author.avatarUrl }}
                style={styles.headerAvatar}
              />
              <Text style={styles.headerName}>{story.author.name}</Text>
              <Text style={styles.headerTime}>
                {storyTimeLabel(item.createdAt)}
              </Text>
            </PressableScale>
            <IconButton
              name="close"
              onPress={dismiss}
              accessibilityLabel="Close story"
              variant="over-media"
            />
          </View>
          {story.audience === 'close_friends' ? (
            <Text style={styles.closeFriends}>Close friends</Text>
          ) : null}
        </View>
        {mediaFailed ? (
          <Text style={styles.mediaError}>
            This video couldn’t be loaded. Tap to continue.
          </Text>
        ) : null}
        {reactionError && reactionError.key === reactionKey ? (
          <View
            pointerEvents="none"
            style={[styles.feedback, { bottom: insets.bottom + 72 }]}
          >
            <ActionFeedback message={reactionError.message} />
          </View>
        ) : null}
        {!own && replyFocused && !hasReply && chatReady && (
          <View style={styles.emojiOverlay} accessibilityViewIsModal>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => Keyboard.dismiss()}
              accessibilityLabel="Close story emoji reactions"
            />
            <View pointerEvents="box-none" style={styles.emojiPanel}>
              <Text style={styles.emojiHint}>Tap to send</Text>
              <View style={styles.emojiGrid}>
                {QUICK_EMOJIS.map(emoji => (
                  <Pressable
                    key={emoji}
                    style={styles.emojiCell}
                    disabled={working}
                    accessibilityRole="button"
                    accessibilityLabel={`Send ${emoji} reaction`}
                    onPress={() => void openAuthorConversation(emoji, true)}
                  >
                    <Text style={styles.emojiLarge}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
        )}
        {!!sentEmoji && (
          <View
            pointerEvents="none"
            style={[styles.feedback, { bottom: insets.bottom + 70 }]}
          >
            <ActionFeedback message={`${sentEmoji} Reaction sent`} />
          </View>
        )}
        <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
          {own ? (
            <>
              <PressableScale
                onPress={() => navigation.navigate('StoryCreator')}
                accessibilityLabel="Add another story"
                style={styles.ownerAction}
              >
                <AppIcon name="plus" size={20} color="#fff" />
                <Text style={styles.ownerLabel}>Add story</Text>
              </PressableScale>
              <PressableScale
                onPress={deleteStory}
                accessibilityLabel="Delete story"
                accessibilityState={{ disabled: working, busy: working }}
                disabled={working}
                style={styles.ownerAction}
              >
                <AppIcon name="trash" size={20} color="#fff" />
                <Text style={styles.ownerLabel}>Delete</Text>
              </PressableScale>
            </>
          ) : (
            <>
              <View style={styles.replyPill}>
                <GlassBackdrop variant="media" radius={glassTokens.radius.pill} />
                <TextInput
                  ref={replyInput}
                  value={reply}
                  onChangeText={setReply}
                  onFocus={() => setReplyFocused(true)}
                  onBlur={() => setReplyFocused(false)}
                  placeholder={chatReady ? 'Reply…' : 'Messaging unavailable'}
                  editable={chatReady && !working}
                  accessibilityLabel="Private story reply"
                  placeholderTextColor="rgba(255,255,255,.65)"
                  style={styles.replyInput}
                  returnKeyType="send"
                  onSubmitEditing={sendReply}
                />
                {!replyFocused && !hasReply && chatReady && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Show story emoji reactions"
                    disabled={working}
                    onPress={() => replyInput.current?.focus()}
                    hitSlop={6}
                  >
                    <Text style={styles.emojiShortcuts}>
                      {QUICK_EMOJIS.slice(0, 3).join('  ')}
                    </Text>
                  </Pressable>
                )}
              </View>
              <IconButton
                name={hasReply ? 'send' : 'heart'}
                onPress={() => void (hasReply ? sendReply() : toggleLike())}
                accessibilityLabel={
                  hasReply
                    ? 'Send story reply'
                    : liked
                    ? 'Remove story reaction'
                    : 'React to story'
                }
                variant="over-media"
                active={hasReply ? undefined : liked}
                filled={liked && !hasReply}
                animateSelection={!hasReply}
                busy={hasReply ? working : reacting}
                disabled={
                  working || (hasReply ? !chatReady : !viewer || reacting)
                }
              />
            </>
          )}
          <IconButton
            name="share"
            onPress={() => void shareStory()}
            accessibilityLabel="Share story"
            variant="over-media"
            disabled={working}
          />
        </View>
        {showAuthor && (
          <View style={styles.authorOverlay} accessibilityViewIsModal>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setShowAuthor(false)}
              accessibilityLabel="Dismiss story profile"
            />
            <Animated.View
              entering={SlideInDown.duration(glassTokens.motion.sheetEnterMs).reduceMotion(
                ReduceMotion.System,
              )}
              style={[
                styles.authorSheet,
                { paddingBottom: insets.bottom + 24 },
              ]}
            >
              <GlassBackdrop variant="media" radius={glassTokens.radius.sheet} squareBottom />
              <View style={styles.sheetHandle} />
              <View style={styles.sheetClose}>
                <IconButton
                  name="close"
                  variant="over-media"
                  onPress={() => setShowAuthor(false)}
                  accessibilityLabel="Close story profile"
                />
              </View>
              <View style={styles.sheetAvatarRing}>
                <Text style={styles.sheetInitial}>
                  {story.author.name.trim().charAt(0).toUpperCase()}
                </Text>
                {!!story.author.avatarUrl && (
                  <Image
                    source={{ uri: story.author.avatarUrl }}
                    style={styles.sheetAvatar}
                  />
                )}
              </View>
              <Text style={styles.sheetName} numberOfLines={2}>
                {story.author.name}
              </Text>
              {!!story.author.handle && (
                <Text style={styles.sheetHandleLabel}>
                  @{story.author.handle.replace(/^@/, '')}
                </Text>
              )}
              <View style={styles.sheetActions}>
                {!own && (
                  <PressableScale
                    style={styles.sheetAction}
                    accessibilityRole="button"
                    disabled={working}
                    accessibilityLabel="Message story author"
                    onPress={() => {
                      if (chatReady && viewer) void openAuthorConversation();
                      else
                        Alert.alert(
                          'Messaging unavailable',
                          'Please try again when Knock chat is connected.',
                        );
                    }}
                  >
                    <AppIcon name="message-circle" size={22} color="#AFC4FF" />
                    <Text style={styles.sheetLabel}>Message</Text>
                  </PressableScale>
                )}
                <PressableScale
                  style={styles.sheetAction}
                  accessibilityRole="button"
                  accessibilityLabel="View story author profile"
                  onPress={() => {
                    setShowAuthor(false);
                    navigateToProfile(navigation, {
                      id: story.author.id,
                      type: story.author.profileType ?? 'personal',
                    });
                  }}
                >
                  <AppIcon name="user" size={22} color="#AFC4FF" />
                  <Text style={styles.sheetLabel}>Profile info</Text>
                </PressableScale>
              </View>
            </Animated.View>
          </View>
        )}
      </AnimatedKeyboardView>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000',
  },
  clipped: { overflow: 'hidden' },
  authorOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'flex-end',
  },
  authorSheet: {
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 16,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#596477',
  },
  sheetClose: { position: 'absolute', top: 14, right: 16 },
  sheetAvatarRing: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 3,
    borderColor: '#809DED',
    backgroundColor: '#273451',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetAvatar: {
    position: 'absolute',
    width: 70,
    height: 70,
    borderRadius: 35,
  },
  sheetInitial: { color: '#fff', fontSize: 30, fontWeight: '700' },
  sheetName: {
    color: '#fff',
    fontSize: 26,
    fontWeight: '800',
    textAlign: 'center',
  },
  sheetHandleLabel: { color: '#AEB9CE', fontSize: 14, marginTop: -10 },
  sheetActions: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
  sheetAction: {
    flex: 1,
    minHeight: 72,
    borderRadius: 20,
    backgroundColor: '#242D40',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 8,
  },
  sheetLabel: { color: '#fff', fontWeight: '600', fontSize: 14 },
  emojiOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.52)',
    paddingTop: 58,
    paddingBottom: 60,
  },
  emojiPanel: { width: '86%', maxWidth: 380, alignItems: 'center', gap: 12 },
  emojiHint: { color: '#fff', fontSize: 14, fontWeight: '700' },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', width: '100%' },
  emojiCell: {
    width: '25%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiLarge: { fontSize: 34 },
  emojiShortcuts: { fontSize: 16, paddingVertical: 8 },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyText: {
    color: '#fff',
    fontSize: 16,
  },
  emptyLink: {
    color: '#5EEAD4',
    fontWeight: '700',
  },
  media: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  textStory: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  textStoryContent: {
    color: '#fff',
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 36,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  topFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  bottomFade: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  chrome: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    gap: 10,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 4,
  },
  progressTrack: {
    flex: 1,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#fff',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  headerAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  headerName: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 14,
  },
  headerTime: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 13,
    fontWeight: '600',
  },
  tapLeft: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: SCREEN_W * 0.3,
  },
  tapRight: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: SCREEN_W * 0.7,
  },
  sticker: {
    position: 'absolute',
    width: 64,
    textAlign: 'center',
    fontSize: 48,
  },
  location: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: '20%',
    color: '#fff',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: 'rgba(0,0,0,.35)',
  },
  closeFriends: {
    alignSelf: 'flex-start',
    color: '#fff',
    backgroundColor: '#258536',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontSize: 11,
  },
  mediaError: {
    position: 'absolute',
    top: '45%',
    alignSelf: 'center',
    color: '#fff',
    padding: 20,
    textAlign: 'center',
  },
  ownerAction: {
    flexDirection: 'row',
    minHeight: 48,
    alignItems: 'center',
    gap: 8,
    padding: 10,
  },
  ownerLabel: { color: '#fff', fontWeight: '600' },
  feedback: { position: 'absolute', alignSelf: 'center', marginHorizontal: 12 },
  footer: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  replyPill: {
    flex: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  replyInput: {
    flex: 1,
    color: '#fff',
    fontSize: 14,
    padding: 0,
  },
});
