import { useLayoutEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { getApiToken } from '@/shared/api/client';
import {
  recordContentFlashView,
  type ContentViewerProfile,
} from '@/shared/api/contentEngagement';
import { createAnalyticsEventId } from '@/shared/api/reelAnalytics';

const MINIMUM_VISIBILITY_MS = 2_000;
const RETRY_DELAY_MS = 3_000;
const RECENT_VIEW_MS = 10 * 60 * 1_000;
const MAX_RECENT_VIEWS = 250;

function createFlashViewTracker(
  viewer: ContentViewerProfile | undefined,
  surface: 'flash' | 'story',
) {
  type Exposure = { timer?: ReturnType<typeof setTimeout> };
  const visible = new Map<string, Exposure>();
  const recent = new Map<string, number>();
  const inFlight = new Set<string>();
  let token: string | null | undefined;
  let candidates: readonly string[] = [];

  const clear = () => {
    for (const exposure of visible.values()) clearTimeout(exposure.timer);
    visible.clear();
  };

  const remember = (id: string) => {
    recent.delete(id);
    recent.set(id, Date.now());
    if (recent.size > MAX_RECENT_VIEWS) {
      const oldest = recent.keys().next();
      if (!oldest.done) recent.delete(oldest.value);
    }
  };

  const update = (ids: readonly string[]) => {
    candidates = ids;
    const sessionToken = getApiToken();
    if (sessionToken !== token) {
      clear();
      recent.clear();
      token = sessionToken;
    }
    if (!viewer || !sessionToken || AppState.currentState !== 'active') {
      clear();
      return;
    }

    const active = new Set(ids);
    for (const [id, exposure] of visible) {
      if (!active.has(id)) {
        clearTimeout(exposure.timer);
        visible.delete(id);
      }
    }

    for (const id of active) {
      if (
        visible.has(id) ||
        Date.now() - (recent.get(id) ?? -Infinity) < RECENT_VIEW_MS
      )
        continue;
      const exposure: Exposure = {};
      visible.set(id, exposure);
      const eligible = () =>
        visible.get(id) === exposure &&
        AppState.currentState === 'active' &&
        getApiToken() === sessionToken;

      const report = async (eventId: string, retry: boolean) => {
        if (!eligible()) return;
        if (inFlight.has(id)) {
          exposure.timer = setTimeout(
            () => void report(eventId, retry),
            RETRY_DELAY_MS,
          );
          return;
        }
        if (Date.now() - (recent.get(id) ?? -Infinity) < RECENT_VIEW_MS) return;
        inFlight.add(id);
        const result = await recordContentFlashView(
          id,
          {
            eventId,
            watchedMs: MINIMUM_VISIBILITY_MS,
          },
          viewer,
          ...(surface === 'story' ? ([surface] as const) : []),
        );
        inFlight.delete(id);
        if (getApiToken() !== sessionToken) return;
        if (result) remember(id);
        else if (retry && eligible()) {
          exposure.timer = setTimeout(
            () => void report(eventId, false),
            RETRY_DELAY_MS,
          );
        }
      };

      exposure.timer = setTimeout(() => {
        void report(createAnalyticsEventId(), true);
      }, MINIMUM_VISIBILITY_MS);
    }
  };

  return { clear, update, resume: () => update(candidates) };
}

export function useFlashPostViews(
  viewer?: ContentViewerProfile | null,
  surface: 'flash' | 'story' = 'flash',
) {
  const id = viewer?.id;
  const type = viewer?.type;
  const tracker = useMemo(
    () =>
      createFlashViewTracker(id && type ? { id, type } : undefined, surface),
    [id, type, surface],
  );
  useLayoutEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') tracker.resume();
      else tracker.clear();
    });
    return () => {
      subscription.remove();
      tracker.clear();
    };
  }, [tracker]);
  return tracker.update;
}
