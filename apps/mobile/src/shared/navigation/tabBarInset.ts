import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Visible control height for the floating pill (icons + labels). */
export const TAB_BAR_VISIBLE_HEIGHT = 66;
export const CLIP_SEEK_TOUCH_HEIGHT = 44;
export const CLIP_SEEK_TAB_GAP = 6;

export function getTabBarBottomPadding(safeAreaBottom: number): number {
  return Math.max(safeAreaBottom, 8) + 8;
}

/** Distance from the window bottom to the visible top edge of the pill. */
export function useTabBarTopInset(): number {
  const { bottom } = useSafeAreaInsets();
  return TAB_BAR_VISIBLE_HEIGHT + getTabBarBottomPadding(bottom);
}

/** Bottom inset so scroll content clears the floating tab bar. */
export function useTabBarBottomInset(extra = 24): number {
  const insets = useSafeAreaInsets();
  return getTabBarBottomInset(insets.bottom, extra);
}

export function getTabBarBottomInset(
  safeAreaBottom: number,
  extra = 24,
): number {
  return TAB_BAR_VISIBLE_HEIGHT + Math.max(safeAreaBottom, 8) + extra;
}
