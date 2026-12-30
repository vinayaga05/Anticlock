import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, type View, useWindowDimensions } from 'react-native';

// ScrollView mounts all children, including off-screen rows nested under filters.
// Notify interested rows after scrolling settles without re-rendering the list.
export const ScrollVisibility = createContext<Set<() => void> | null>(null);

export function useScrollVisibility() {
  const listeners = useMemo(() => new Set<() => void>(), []);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    listeners,
    notify() {
      if (!listeners.size) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(
        () => listeners.forEach(check => check()),
        250,
      );
    },
  };
}

// Stop measuring once a row has qualified. Its live query can then be shared
// with the profile until the results are replaced or the screen is closed.
export function useSeenOnScreen(id: string, enabled: boolean) {
  const listeners = useContext(ScrollVisibility);
  const ref = useRef<View>(null);
  const [seen, setSeen] = useState<string>();
  const { height, width } = useWindowDimensions();
  useEffect(() => {
    if (!enabled || seen === id) return;
    let active = true;
    const check = () => {
      if (AppState.currentState !== 'active') return;
      ref.current?.measureInWindow((x, y, w, h) => {
        if (
          active &&
          h > 0 &&
          w > 0 &&
          x < width &&
          x + w > 0 &&
          Math.min(y + h, height) - Math.max(y, 0) >= h * 0.5
        )
          setSeen(id);
      });
    };
    const timer = setTimeout(check, 300);
    listeners?.add(check);
    const subscription = AppState.addEventListener('change', check);
    return () => {
      active = false;
      subscription.remove();
      clearTimeout(timer);
      listeners?.delete(check);
    };
  }, [enabled, height, width, id, seen, listeners]);
  return { ref, seen: enabled && seen === id };
}
