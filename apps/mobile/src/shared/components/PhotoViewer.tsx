import React, { useState } from 'react';
import {
  Image,
  Modal,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { MediaGestureBoundary } from '@/shared/components/MediaGestureBoundary';
import { PinchZoomMedia } from '@/shared/components/PinchZoomMedia';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { palette } from '@/shared/theme/colors';
import {
  MEDIA_VIEWER_TRANSITION,
  minimizingMediaStyle,
  shouldDismissMediaViewer,
} from './mediaViewerMotion';

export function PhotoViewer({
  url,
  imageLabel,
  onClose,
}: {
  url: string | number;
  imageLabel: string;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const { width, height } = useWindowDimensions();
  const openness = useSharedValue(1);
  const drag = useSharedValue(0);
  const backdrop = useSharedValue(0);
  const closing = useSharedValue(false);
  const photoMotion = useAnimatedStyle(() => {
    const frame = minimizingMediaStyle(
      openness.value,
      drag.value,
      width,
      height,
    );
    return { ...frame, opacity: frame.opacity * backdrop.value };
  });
  const backdropMotion = useAnimatedStyle(() => ({
    opacity:
      backdrop.value *
      openness.value *
      (1 - Math.min(0.65, drag.value / Math.max(1, height))),
  }));

  const dismiss = React.useCallback(() => {
    'worklet';
    if (closing.value) return;
    closing.value = true;
    openness.value = withTiming(0, MEDIA_VIEWER_TRANSITION, finished => {
      if (finished) runOnJS(onClose)();
    });
  }, [closing, onClose, openness]);
  const pan = React.useMemo(() => Gesture.Pan()
    .activeOffsetY(12)
    .failOffsetX([-18, 18])
    .onUpdate(event => {
      if (!closing.value) drag.value = Math.max(0, event.translationY);
    })
    .onEnd((event, success) => {
      if (
        success &&
        shouldDismissMediaViewer(event.translationY, event.velocityY)
      ) {
        dismiss();
      }
    })
    .onFinalize(() => {
      if (!closing.value) drag.value = withTiming(0, MEDIA_VIEWER_TRANSITION);
    }), [closing, drag, dismiss]);

  return (
    <Modal
      visible
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onShow={() => {
        backdrop.value = withTiming(1, MEDIA_VIEWER_TRANSITION);
      }}
      onRequestClose={dismiss}
    >
      <StatusBar barStyle="light-content" />
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View
          pointerEvents="none"
          style={[styles.backdrop, backdropMotion]}
        />
        <MediaGestureBoundary gesture={pan}>
        <GestureDetector gesture={pan}>
          <Animated.View style={[styles.root, photoMotion]}>
            <SafeAreaProvider style={styles.fill}>
              <SafeAreaView
                style={styles.root}
                accessibilityViewIsModal
                onAccessibilityEscape={dismiss}
              >
                <View style={styles.header}>
                  <IconButton
                    name="x"
                    variant="media"
                    accessibilityLabel="Close photo"
                    onPress={dismiss}
                  />
                </View>
                {failed ? (
                  <View style={styles.recovery}>
                    <Text style={styles.label}>Couldn’t load photo</Text>
                    <PressableScale
                      accessibilityLabel="Retry photo"
                      style={styles.retry}
                      onPress={() => {
                        setRetry(count => count + 1);
                        setFailed(false);
                      }}
                    >
                      <Text style={styles.label}>Try again</Text>
                    </PressableScale>
                  </View>
                ) : (
                  <View style={styles.viewport}>
                    <PinchZoomMedia mediaKey={url}>
                      <Image
                        source={typeof url === 'number' ? url : { uri: url, cache: retry ? 'reload' : 'default' }}
                        style={styles.photo}
                        resizeMode="contain"
                        accessibilityLabel={imageLabel}
                        onError={() => setFailed(true)}
                      />
                    </PinchZoomMedia>
                  </View>
                )}
              </SafeAreaView>
            </SafeAreaProvider>
          </Animated.View>
        </GestureDetector>
        </MediaGestureBoundary>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  root: { flex: 1, backgroundColor: palette.black, overflow: 'hidden' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: palette.black },
  header: { alignItems: 'flex-end', paddingHorizontal: 12, paddingTop: 4 },
  viewport: { flex: 1, minHeight: 0 },
  photo: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  recovery: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  label: { color: palette.white, fontSize: 16 },
  retry: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 },
});
