import { Alert } from 'react-native';
import { chatKnockItemSchema, type ChatKnockItem } from '@anticlock/contracts';
import type { RootStackParamList } from '@/shared/navigation/types';

type KnockNavigator = {
  navigate: (screen: 'Inbox', params: RootStackParamList['Inbox']) => void;
};

export function openKnockShare(
  navigation: KnockNavigator,
  item: ChatKnockItem,
  caption?: string,
) {
  const parsed = chatKnockItemSchema.safeParse(item);
  if (!parsed.success) {
    Alert.alert('Could not share in Knock', 'This item is unavailable.');
    return;
  }
  navigation.navigate('Inbox', {
    sharePayload: { kind: 'knock', item: parsed.data },
    ...(caption?.trim() ? { shareCaption: caption.trim().slice(0, 5000) } : {}),
  });
}

export function chooseKnockShare(
  navigation: KnockNavigator,
  item: ChatKnockItem,
  onExternal: () => void | Promise<void>,
  onClose?: () => void,
) {
  Alert.alert(
    'Share',
    undefined,
    [
      { text: 'Cancel', style: 'cancel', onPress: onClose },
      {
        text: 'Share externally',
        onPress: () => {
          void Promise.resolve()
            .then(onExternal)
            .finally(onClose)
            .catch(() => undefined);
        },
      },
      {
        text: 'Send through Knock',
        onPress: () => {
          openKnockShare(navigation, item);
          onClose?.();
        },
      },
    ],
    { cancelable: true, onDismiss: onClose },
  );
}
