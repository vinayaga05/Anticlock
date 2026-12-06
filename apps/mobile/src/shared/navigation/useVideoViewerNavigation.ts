import { useCallback, useRef } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect, useNavigation, usePreventRemove, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import type { RootStackParamList } from './types';
import { videoBackAction, videoBackLabel, type VideoFallbackTab } from './videoViewerNavigation';

export function useVideoViewerNavigation(fallback: VideoFallbackTab, beforeBack?: () => void | Promise<unknown>) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute();
  const preparation = useRef(beforeBack);
  preparation.current = beforeBack;
  const closing = useRef(false);
  const commentsOpen = useCommentsSheetStore(s => s.hostKey === route.key && (s.open || s.closing));
  const closeComments = useCallback(() => {
    const sheet = useCommentsSheetStore.getState();
    if (sheet.hostKey !== route.key || !(sheet.open || sheet.closing)) return false;
    if (!sheet.closing) sheet.requestClose();
    return true;
  }, [route.key]);
  // In-page sheets must consume the iOS back gesture as well as header/Android Back.
  usePreventRemove(commentsOpen, closeComments);
  const goBack = useCallback(() => {
    if (closeComments() || closing.current) return;
    closing.current = true;
    const finish = () => {
      if (navigation.isFocused()) navigation.dispatch(videoBackAction(navigation.getState(), fallback));
      closing.current = false;
    };
    let pending: void | Promise<unknown>;
    try { pending = preparation.current?.(); }
    catch { finish(); return; }
    if (pending) void pending.then(finish, finish);
    else finish();
  }, [closeComments, fallback, navigation]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { goBack(); return true; });
    return () => subscription.remove();
  }, [goBack]));
  return { goBack, backLabel: videoBackLabel(navigation.getState(), fallback) };
}
