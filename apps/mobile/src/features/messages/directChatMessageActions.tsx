import React from 'react';
import type { Channel, LocalMessage } from 'stream-chat';
import {
  messageActions,
  type MessageActionsProp,
} from 'stream-chat-react-native';
import type { GroupProfileRef } from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { useTheme } from '@/shared/hooks/useTheme';
import { readStarredMessageIds, setMessageStar } from './directChatHistory';

function StarMessageIcon() {
  const theme = useTheme();
  return <AppIcon name="star" size={20} color={theme.colors.textPrimary} />;
}

function MessageInfoIcon() {
  const theme = useTheme();
  return <AppIcon name="info" size={20} color={theme.colors.textPrimary} />;
}

export function directMessageActions(
  viewer: GroupProfileRef | null,
  channel: Channel,
  onInfo: (message: LocalMessage) => void,
): MessageActionsProp {
  return args => {
    const actions = messageActions(args);
    if (
      args.error ||
      args.message.type !== 'regular' ||
      args.message.deleted_at ||
      args.message.status === 'sending' ||
      args.message.status === 'failed'
    )
      return actions;
    const { message } = args;
    if (viewer) {
      const starred = readStarredMessageIds(viewer, channel.cid).includes(message.id);
      actions.unshift({
        title: starred ? 'Unstar message' : 'Star message',
        icon: <StarMessageIcon />,
        type: 'standard',
        actionType: 'starMessage',
        action: () => setMessageStar(viewer, channel.cid, message.id, !starred),
      });
    }
    if (args.isMyMessage && !args.isThreadMessage) {
      actions.unshift({
        title: 'Message info',
        icon: <MessageInfoIcon />,
        type: 'standard',
        actionType: 'messageInfo',
        action: () => onInfo(message),
      });
    }
    return actions;
  };
}
