import React, { createContext, useContext } from 'react';
import { ScrollView } from 'react-native';
import type { Gesture } from 'react-native-gesture-handler';

export const MainTabSwipeContext = createContext<ReturnType<typeof Gesture.Pan> | null>(null);

export type MainTabScrollViewProps = React.ComponentPropsWithRef<typeof ScrollView>;
export const MainTabScrollViewContext =
  createContext<React.ComponentType<MainTabScrollViewProps>>(ScrollView);
type ScrollBoundaryProps = { children: React.ReactElement };
export const MainTabVerticalScrollContext =
  createContext<React.ComponentType<ScrollBoundaryProps>>(({ children }) => children);

export function MainTabHorizontalScrollView(props: MainTabScrollViewProps) {
  const TabScrollView = useContext(MainTabScrollViewContext);
  return <TabScrollView horizontal {...props} />;
}

export function MainTabVerticalScrollBoundary(props: ScrollBoundaryProps) {
  const ScrollBoundary = useContext(MainTabVerticalScrollContext);
  return <ScrollBoundary {...props} />;
}
