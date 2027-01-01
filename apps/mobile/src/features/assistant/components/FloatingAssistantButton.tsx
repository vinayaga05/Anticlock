import React from 'react';
import {
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  Text,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CLIP_SEEK_TAB_GAP, CLIP_SEEK_TOUCH_HEIGHT, useTabBarTopInset } from '@/shared/navigation/tabBarInset';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { AdaptiveGlyph } from '@/shared/components/AdaptiveGlyph';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { stopGenieSpeech } from '../services/speechOutput';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
import { STORAGE_KEYS } from '@/shared/constants';
import { storage } from '@/shared/services/storage';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';

const BUTTON_SIZE = 52;
const DEFAULT_RIGHT = 16;
const DEFAULT_BOTTOM = 88;
const DRAG_HOLD_MS = 260;
const CLIP_ACTION_EDGE_WIDTH = 66;
const CHAT_SCREENS = new Set(['Thread', 'NewGroup', 'GroupRequests', 'GroupThread', 'GroupDetails', 'ChatSharedMedia']);

type Position = { x: number; y: number };
type PositionRatio = { x: number; y: number };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function loadSavedPosition(): PositionRatio | null {
  const raw = storage.getString(STORAGE_KEYS.ASSISTANT_BUTTON_POSITION);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PositionRatio>;
    if (
      typeof value.x !== 'number' ||
      typeof value.y !== 'number' ||
      !Number.isFinite(value.x) ||
      !Number.isFinite(value.y)
    ) {
      return null;
    }
    return { x: clamp(value.x, 0, 1), y: clamp(value.y, 0, 1) };
  } catch {
    return null;
  }
}

function boundsFor(
  width: number,
  height: number,
  topInset: number,
  bottomInset: number,
) {
  return {
    minX: 8,
    maxX: Math.max(8, width - BUTTON_SIZE - 8),
    minY: Math.max(8, topInset + 8),
    maxY: Math.max(8, height - BUTTON_SIZE - Math.max(bottomInset, 8)),
  };
}

function positionFromSaved(
  saved: PositionRatio | null,
  bounds: ReturnType<typeof boundsFor>,
): Position {
  if (!saved) {
    return {
      x: clamp(bounds.maxX - (DEFAULT_RIGHT - 8), bounds.minX, bounds.maxX),
      y: clamp(bounds.maxY - (DEFAULT_BOTTOM - 8), bounds.minY, bounds.maxY),
    };
  }
  return {
    x: bounds.minX + (bounds.maxX - bounds.minX) * saved.x,
    y: bounds.minY + (bounds.maxY - bounds.minY) * saved.y,
  };
}

export function FloatingAssistantButton() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const enabled = useAssistantStore(s => s.enabled &&
    s.currentScreen !== 'ProfileClips' && s.currentScreen !== 'ProviderVideos' &&
    s.currentScreen !== 'ClipUpload' && s.currentScreen !== 'ClipComposer' && s.currentScreen !== 'FollowSuggestions' &&
    !CHAT_SCREENS.has(s.currentScreen ?? ''));
  const onClipsTab = useAssistantStore(s => s.currentScreen === 'PlayFeed');
  const dockInHeader = useAssistantStore(s => Platform.OS === 'android' &&
    (s.currentScreen === 'EventDetail' || s.currentScreen === 'ExploreSubmissionDetail'));
  const compact = useAssistantStore(s => s.currentScreen === 'PlayFeed' || s.currentScreen === 'ProviderClips');
  const tabBarTop = useTabBarTopInset();
  const open = useAssistantStore(s => s.open);
  const clipPreviewOpen = useCommentsSheetStore(s => (s.open || s.closing) && Boolean(s.clipPreviewProgress));
  const speaking = useAssistantStore(s => s.speaking);
  const openAssistant = useAssistantStore(s => s.openAssistant);
  const savedPosition = React.useRef(loadSavedPosition()).current;
  const bounds = React.useMemo(
    () => boundsFor(width, height, insets.top, insets.bottom),
    [height, insets.bottom, insets.top, width],
  );
  const [position, setPosition] = React.useState<Position>(() =>
    positionFromSaved(savedPosition, bounds),
  );
  const dockPosition = positionFromSaved(null, bounds);
  // A saved position can put Genie over the Clips action rail. Keep the
  // saved coordinates for other screens and use the dock below the rail.
  const dockedPosition = compact && position.x + BUTTON_SIZE > width - CLIP_ACTION_EDGE_WIDTH && position.y < dockPosition.y
    ? dockPosition
    : position;
  // Leave the entire seek hit area available even with a saved Genie position.
  const seekClearance = tabBarTop + CLIP_SEEK_TAB_GAP + CLIP_SEEK_TOUCH_HEIGHT;
  let visiblePosition = dockedPosition;
  if (dockInHeader) {
    // Keep the event actions clear and leave the saved position for other screens.
    visiblePosition = { x: bounds.maxX, y: insets.top + 2 };
  } else if (onClipsTab) {
    visiblePosition = { ...dockedPosition, y: Math.min(dockedPosition.y, Math.max(bounds.minY, height - BUTTON_SIZE - seekClearance)) };
  }
  const positionRef = React.useRef(position);
  const visiblePositionRef = React.useRef(visiblePosition);
  visiblePositionRef.current = visiblePosition;
  const dragStarted = React.useRef(false);
  const holdTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPosition = React.useRef(position);

  const setClampedPosition = React.useCallback(
    (next: Position) => {
      const clamped = {
        x: clamp(next.x, bounds.minX, bounds.maxX),
        y: clamp(next.y, bounds.minY, bounds.maxY),
      };
      positionRef.current = clamped;
      setPosition(clamped);
    },
    [bounds],
  );

  React.useEffect(() => {
    setClampedPosition(positionRef.current);
  }, [setClampedPosition]);

  const clearHoldTimer = React.useCallback(() => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }, []);

  React.useEffect(() => clearHoldTimer, [clearHoldTimer]);

  const persistPosition = React.useCallback(() => {
    const { x, y } = positionRef.current;
    const xRange = Math.max(1, bounds.maxX - bounds.minX);
    const yRange = Math.max(1, bounds.maxY - bounds.minY);
    storage.set(
      STORAGE_KEYS.ASSISTANT_BUTTON_POSITION,
      JSON.stringify({
        x: (x - bounds.minX) / xRange,
        y: (y - bounds.minY) / yRange,
      }),
    );
  }, [bounds]);

  const responder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStarted.current = false;
          startPosition.current = visiblePositionRef.current;
          clearHoldTimer();
          if (!dockInHeader) {
            holdTimer.current = setTimeout(() => {
              dragStarted.current = true;
            }, DRAG_HOLD_MS);
          }
        },
        onPanResponderMove: (_event, gesture) => {
          if (!dragStarted.current) return;
          setClampedPosition({
            x: startPosition.current.x + gesture.dx,
            y: startPosition.current.y + gesture.dy,
          });
        },
        onPanResponderRelease: () => {
          clearHoldTimer();
          if (dragStarted.current) {
            persistPosition();
          } else {
            openAssistant();
          }
          dragStarted.current = false;
        },
        onPanResponderTerminate: () => {
          clearHoldTimer();
          dragStarted.current = false;
        },
      }),
    [clearHoldTimer, dockInHeader, openAssistant, persistPosition, setClampedPosition],
  );

  if (!enabled || open || clipPreviewOpen) return null;
  if (speaking) return (
    <Pressable accessibilityRole="button" accessibilityLabel="Stop Genie reply"
      onPress={stopGenieSpeech}
      style={[styles.wrap, { left: visiblePosition.x, top: visiblePosition.y }, theme.shadows.float]}>
      <GlassBackdrop variant="selected" radius={BUTTON_SIZE / 2} />
      <Text style={styles.stopLabel}>Stop</Text>
    </Pressable>
  );

  return (
    <View
      {...responder.panHandlers}
      accessible
      accessibilityRole="button"
      accessibilityHint={dockInHeader ? undefined : 'Long press and drag to move Genie.'}
      accessibilityLabel="Open Genie"
      onAccessibilityTap={() => openAssistant()}
      style={[
        styles.wrap,
        {
          left: visiblePosition.x,
          top: visiblePosition.y,
        },
      ]}
    >
      <AdaptiveGlyph fallback={theme.mode === 'dark' || onClipsTab ? '#fff' : '#000'}>
        {ink => <AppIcon name="sparkles" size={compact ? 19 : 22} color={ink} />}
      </AdaptiveGlyph>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    zIndex: 120,
    elevation: 120,
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: BUTTON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopLabel: { color: '#fff', fontWeight: '700' },
});
