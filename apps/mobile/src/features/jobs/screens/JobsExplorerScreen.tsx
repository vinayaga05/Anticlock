import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';

const sceneImage = require('../../../../assets/jobs/knock-jobs-scene.webp');

const chapters = [
  {
    label: 'Search',
    icon: 'search',
    title: 'Start your search',
    description: 'Find roles by title, company, or location.',
  },
  {
    label: 'Profile',
    icon: 'profile',
    title: 'Prepare your profile',
    description: 'Review your profile before starting an application.',
  },
  {
    label: 'Apply',
    icon: 'file-text',
    title: 'Take the next step',
    description:
      'Open a role to see how to apply, or revisit your applications.',
  },
] as const;

const chapterPositions = [0, 1, 2];
const cameraTiming = { duration: 480, easing: Easing.out(Easing.cubic) };
const tiltHome = { x: 0, y: 0 };
const fullCycle = 2 * Math.PI;
const sceneInk = '#0E2142';
const sceneText = '#E2EEFF';

type Props = {
  onBack: () => void;
  onSearch: () => void;
  onApplications: () => void;
  onProfile: () => void;
  active?: boolean;
};

function StageControl({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.stageControl,
        pressed && styles.stageControlPressed,
      ]}
    >
      <AppIcon name={icon} color={palette.white} size={21} />
    </Pressable>
  );
}

export function JobsExplorerScreen({
  onBack,
  onSearch,
  onApplications,
  onProfile,
  active = true,
}: Props) {
  const { colors, mode, spacing, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const { reduceMotion } = useGlassAccessibility();
  const [chapterIndex, setChapterIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const camera = useSharedValue(0);
  const phase = useSharedValue(0);
  const tilt = useSharedValue(tiltHome);
  const tiltOrigin = useSharedValue(tiltHome);

  const chapter = chapters[chapterIndex];
  const canTilt = active && !reduceMotion;
  const animate = canTilt && !paused;
  const artHeight = Math.max(146, Math.min(width * 0.83, height * 0.39, 430));
  const stackTabs = fontScale >= 1.6 || width < 320;
  const actionInk = mode === 'dark' ? '#BDD7FF' : colors.primaryMuted;

  useEffect(() => {
    if (!animate) return;
    phase.value = withRepeat(
      withTiming(phase.value + fullCycle, {
        duration: 7400,
        easing: Easing.linear,
      }),
      -1,
    );
    return () => cancelAnimation(phase);
  }, [animate, phase]);

  useEffect(() => {
    if (!reduceMotion) return;
    camera.value = chapterIndex;
    tilt.value = tiltHome;
  }, [camera, chapterIndex, reduceMotion, tilt]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canTilt)
        .maxPointers(1)
        .activeOffsetX([-8, 8])
        .failOffsetY([-13, 13])
        .onStart(() => {
          cancelAnimation(tilt);
          tiltOrigin.value = tilt.value;
        })
        .onUpdate(({ translationX, translationY }) => {
          tilt.value = {
            x: Math.max(
              -10,
              Math.min(10, tiltOrigin.value.x + translationX / 9),
            ),
            y: Math.max(
              -7,
              Math.min(7, tiltOrigin.value.y + translationY / 13),
            ),
          };
        }),
    [canTilt, tilt, tiltOrigin],
  );

  const artworkMotion = useAnimatedStyle(() => {
    const view = camera.value;
    const angle = reduceMotion ? tiltHome : tilt.value;
    const drift = reduceMotion ? 0 : Math.sin(phase.value) * 3;
    return {
      transform: [
        { perspective: 780 },
        {
          translateX:
            interpolate(view, chapterPositions, [0, -20, -28]) + angle.x * 0.65,
        },
        { translateY: interpolate(view, chapterPositions, [0, 9, -4]) + drift },
        { rotateY: `${angle.x}deg` },
        { rotateX: `${-angle.y}deg` },
        { scale: interpolate(view, chapterPositions, [1, 1.1, 1.14]) },
      ],
    };
  });

  const stageLight = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(camera.value, chapterPositions, [
      palette.navy,
      '#103646',
      '#23304C',
    ]),
  }));

  const resetTilt = () => {
    tilt.value = animate ? withTiming(tiltHome, cameraTiming) : tiltHome;
  };

  const selectChapter = (next: number) => {
    setChapterIndex(next);
    camera.value = animate ? withTiming(next, cameraTiming) : next;
    resetTilt();
  };

  const toggleMotion = () => {
    if (paused) {
      camera.value = withTiming(chapterIndex, cameraTiming);
    } else {
      cancelAnimation(camera);
      cancelAnimation(tilt);
    }
    setPaused(!paused);
  };

  const detailsStyle = { backgroundColor: colors.background };
  const footerInset = { paddingBottom: Math.max(insets.bottom, spacing.md) };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'left', 'right']}
      testID="jobs-explorer-screen"
    >
      {active ? <StatusBar barStyle="light-content" /> : null}
      <View style={styles.header}>
        <StageControl
          icon="back"
          label="Back to jobs"
          onPress={onBack}
          testID="jobs-explorer-back"
        />
        <Text
          accessibilityRole="header"
          style={[typography.title, styles.headerTitle]}
        >
          Explore in 3D
        </Text>
        {!reduceMotion ? (
          <StageControl
            icon={paused ? 'play' : 'pause'}
            label={paused ? 'Resume scene motion' : 'Pause scene motion'}
            onPress={toggleMotion}
            testID="jobs-explorer-motion"
          />
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={[styles.stage, stageLight]}>
          <GestureDetector gesture={pan}>
            <View style={[styles.artworkViewport, { height: artHeight }]}>
              <Animated.View style={[styles.artwork, artworkMotion]}>
                <Image
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel="Three sculpted doorways on a terraced map"
                  source={sceneImage}
                  resizeMode="contain"
                  style={styles.sceneImage}
                />
              </Animated.View>
            </View>
          </GestureDetector>
          {!reduceMotion ? (
            <View style={styles.sceneControls}>
              <View style={styles.gestureHint}>
                <AppIcon name="package" size={15} color={sceneText} />
                <Text style={[typography.bodySmall, styles.gestureText]}>
                  Drag to tilt
                </Text>
              </View>
              <StageControl
                icon="refresh"
                label="Reset scene tilt"
                onPress={resetTilt}
                testID="jobs-explorer-reset"
              />
            </View>
          ) : null}
        </Animated.View>

        <View style={[styles.details, detailsStyle]}>
          <View style={[styles.tabs, stackTabs && styles.stackedTabs]}>
            {chapters.map(({ label, icon }, index) => {
              const selected = index === chapterIndex;
              const textColor = selected ? actionInk : colors.textSecondary;
              return (
                <Pressable
                  key={label}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => selectChapter(index)}
                  testID={`jobs-explorer-chapter-${label.toLowerCase()}`}
                  style={({ pressed }) => [
                    styles.tab,
                    !stackTabs && styles.horizontalTab,
                    {
                      borderColor: selected
                        ? colors.primarySoft
                        : colors.borderStrong,
                      backgroundColor: selected
                        ? colors.primarySoft
                        : colors.surface,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <AppIcon name={icon} size={18} color={textColor} />
                  <Text
                    style={[
                      typography.bodySmall,
                      styles.tabLabel,
                      { color: textColor },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.chapterCopy}>
            <Text
              accessibilityRole="header"
              accessibilityLiveRegion="polite"
              style={[typography.title, { color: colors.textPrimary }]}
            >
              {chapter.title}
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              {chapter.description}
            </Text>
            {chapter.label === 'Profile' ? (
              <Button
                variant="ghost"
                title="View profile"
                icon="arrow-right"
                iconPosition="right"
                onPress={onProfile}
                foregroundColor={actionInk}
                style={styles.profileAction}
              />
            ) : null}
          </View>
        </View>
      </ScrollView>

      <View style={[styles.footer, detailsStyle, footerInset]}>
        <Button
          title="Search jobs"
          icon="arrow-right"
          iconPosition="right"
          onPress={onSearch}
          foregroundColor={palette.white}
          style={styles.footerAction}
        />
        <Button
          title="Applications"
          variant="secondary"
          onPress={onApplications}
          foregroundColor={actionInk}
          style={{
            ...styles.footerAction,
            backgroundColor: colors.surface,
            borderColor: colors.borderStrong,
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: sceneInk },
  header: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerTitle: { color: palette.white, flex: 1 },
  stageControl: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderColor: 'rgba(255,255,255,0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
  },
  stageControlPressed: { backgroundColor: 'rgba(255,255,255,0.18)' },
  scrollContent: { flexGrow: 1 },
  stage: { paddingTop: 4, paddingBottom: 10 },
  artworkViewport: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  artwork: { width: '94%', height: '98%', maxWidth: 650 },
  sceneImage: { width: '100%', height: '100%' },
  sceneControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
  },
  gestureHint: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 52,
    gap: 6,
  },
  gestureText: { color: sceneText, flexShrink: 1 },
  details: {
    flexGrow: 1,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 10,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    gap: 16,
  },
  tabs: { flexDirection: 'row', gap: 8 },
  stackedTabs: { flexDirection: 'column' },
  horizontalTab: { flex: 1 },
  tab: {
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tabLabel: { fontWeight: '700', flexShrink: 1 },
  pressed: { opacity: 0.74 },
  chapterCopy: { gap: 4 },
  profileAction: {
    minHeight: 44,
    alignSelf: 'flex-start',
    paddingHorizontal: 2,
  },
  footer: { paddingHorizontal: 18, paddingTop: 4, gap: 8 },
  footerAction: { minHeight: 48 },
});
