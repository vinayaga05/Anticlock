import React from 'react';
import type { Channel } from 'stream-chat';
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

export function directMessageActions(
  viewer: GroupProfileRef,
  channel: Channel,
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
    const id = args.message.id;
    const starred = readStarredMessageIds(viewer, channel.cid).includes(id);
    return [
      {
        title: starred ? 'Unstar message' : 'Star message',
        icon: <StarMessageIcon />,
        type: 'standard',
        actionType: 'starMessage',
        action: () => setMessageStar(viewer, channel.cid, id, !starred),
      },
      ...actions,
    ];
  };
}
