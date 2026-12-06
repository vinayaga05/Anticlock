import { StackActions, type NavigationState, type PartialState } from '@react-navigation/native';
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack';

export type VideoFallbackTab = 'Flash' | 'PlayFeed';
type ViewerState = NavigationState | PartialState<NavigationState>;

const labels: Record<string, string> = {
  Flash: 'Flash', PlayFeed: 'Clips', Search: 'Search', SavedHub: 'Saved',
  Profile: 'profile', BusinessProfile: 'profile', SharedFlashPost: 'post',
  Thread: 'conversation', GroupThread: 'conversation', Notifications: 'notifications',
};

export function videoBackLabel(state: ViewerState, fallback: VideoFallbackTab) {
  let previous = state.routes[(state.index ?? state.routes.length - 1) - 1];
  while (previous?.state) {
    previous = previous.state.routes[previous.state.index ?? previous.state.routes.length - 1];
  }
  return `Back to ${labels[previous?.name ?? fallback] ?? 'previous screen'}`;
}

/** Pop the viewer's stack, never the video pager or the tab navigator below it. */
export function videoBackAction(state: ViewerState, fallback: VideoFallbackTab) {
  const index = state.index ?? state.routes.length - 1;
  return {
    ...(index > 0 ? StackActions.pop(1) : StackActions.replace('Main', { screen: fallback })),
    ...(state.key ? { target: state.key } : {}),
    source: state.routes[index]?.key,
  };
}

export const videoViewerScreenOptions: NativeStackNavigationOptions = {
  headerShown: false,
  presentation: 'card',
  animation: 'slide_from_right',
  gestureEnabled: true,
  gestureDirection: 'horizontal',
  freezeOnBlur: false,
};
