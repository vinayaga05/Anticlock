import { Platform, requireNativeComponent, UIManager, type ViewProps } from 'react-native';

export type AndroidClipSwipeConfig = {
  activeId: string;
  targetId: string | null;
  direction: number;
};

const viewName = 'ClipSwipePreview';

// An older Android binary serving a newer JS bundle can still use the JS preview.
export const AndroidClipSwipePreview = Platform.OS === 'android' && UIManager.hasViewManagerConfig(viewName)
  ? requireNativeComponent<ViewProps & { previewConfig: AndroidClipSwipeConfig | null }>(viewName)
  : null;
