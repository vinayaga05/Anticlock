import React, { PropsWithChildren, useRef } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  StyleSheet,
  View,
  ViewStyle,
  type LayoutChangeEvent,
} from 'react-native';
import { KeyboardAwareScrollView as ScrollView } from '@/shared/components/KeyboardAwareScrollView';
import {
  SafeAreaView,
  Edge,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { healthTheme } from '@/shared/theme/healthTheme';
import { getTabBarBottomInset } from '@/shared/navigation/tabBarInset';

const scrollEndThreshold = 144;

interface ScreenContainerProps extends PropsWithChildren {
  scrollable?: boolean;
  padded?: boolean;
  contentStyle?: ViewStyle;
  edges?: Edge[];
  /** When false (stack screens with a nav header), skip top safe-area inset. */
  tabAware?: boolean;
  /** Clinical soft-blue backdrop for health flows. */
  variant?: 'default' | 'health';
  scrollRef?: React.Ref<ScrollView>;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onViewportLayout?: (event: LayoutChangeEvent) => void;
  onEndReached?: () => void;
}

export function ScreenContainer({
  children,
  scrollable = false,
  padded = true,
  contentStyle,
  edges,
  tabAware = true,
  variant = 'default',
  scrollRef,
  refreshControl,
  onScroll,
  onViewportLayout,
  onEndReached,
}: ScreenContainerProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const isHealth = variant === 'health';
  const bottomPad = tabAware
    ? getTabBarBottomInset(insets.bottom)
    : theme.spacing.lg;

  // Stack screens already get top inset from the native header — don't double it.
  const resolvedEdges: Edge[] =
    edges ?? (tabAware ? ['top', 'left', 'right'] : ['left', 'right']);

  const scrollMetrics = useRef({
    offset: 0,
    contentHeight: 0,
    viewportHeight: 0,
  });
  const checkScrollEnd = () => {
    const { offset, contentHeight, viewportHeight } = scrollMetrics.current;
    if (
      contentHeight > 0 &&
      viewportHeight > 0 &&
      contentHeight - Math.max(0, offset) - viewportHeight <= scrollEndThreshold
    ) {
      onEndReached?.();
    }
  };

  const content = (
    <View
      style={[
        styles.content,
        padded && {
          paddingHorizontal: theme.spacing.lg,
          paddingTop: tabAware ? theme.spacing.sm : theme.spacing.md,
          gap: theme.spacing.lg,
        },
        { paddingBottom: bottomPad },
        contentStyle,
      ]}
    >
      {children}
    </View>
  );

  return (
    <SafeAreaView
      edges={resolvedEdges}
      style={[
        styles.safeArea,
        {
          backgroundColor: isHealth
            ? healthTheme.background
            : theme.colors.background,
        },
      ]}
    >
      {scrollable ? (
        <ScrollView
          ref={scrollRef}
          refreshControl={refreshControl}
          onScroll={
            !onEndReached
              ? onScroll
              : event => {
                  onScroll?.(event);
                  const { contentOffset, contentSize, layoutMeasurement } =
                    event.nativeEvent;
                  scrollMetrics.current = {
                    offset: contentOffset.y,
                    contentHeight: contentSize.height,
                    viewportHeight: layoutMeasurement.height,
                  };
                  checkScrollEnd();
                }
          }
          onLayout={
            !onEndReached
              ? onViewportLayout
              : event => {
                  onViewportLayout?.(event);
                  scrollMetrics.current.viewportHeight =
                    event.nativeEvent.layout.height;
                  checkScrollEnd();
                }
          }
          onContentSizeChange={
            onEndReached &&
            ((_width, height) => {
              scrollMetrics.current.contentHeight = height;
              checkScrollEnd();
            })
          }
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  // Avoid flexGrow:1 here — it stretches horizontal ScrollViews (filter pills) into tall columns.
  scrollContent: { flexGrow: 0 },
  content: {},
});
