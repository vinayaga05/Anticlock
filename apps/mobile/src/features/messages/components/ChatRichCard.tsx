import React from 'react';
import type { ChatRichPayload, GroupProfileRef } from '@anticlock/contracts';
import { ChatContactCard, ChatReactionCard } from './ChatContactReactionCards';
import { ChatPollCard } from './ChatPollCard';
import { SharedKnockItemCard } from './SharedKnockItemCard';
import { SharedKnockPostCard } from './SharedKnockPostCard';

type Scope = { type: 'direct' | 'group'; conversationId: string };

export function ChatRichCard({
  payload,
  scope,
  viewer,
  messageId,
  messageTextColor,
}: {
  payload: ChatRichPayload;
  scope?: Scope;
  viewer?: GroupProfileRef | null;
  messageId?: string;
  messageTextColor?: string;
}) {
  if (payload.kind === 'contact') return <ChatContactCard contact={payload} />;
  if (payload.kind === 'poll') {
    return (
      <ChatPollCard
        poll={payload}
        scope={scope}
        viewer={viewer}
        messageId={messageId}
        messageTextColor={messageTextColor}
      />
    );
  }
  if (payload.kind === 'knock') {
    const { item } = payload;
    const actor = messageId ? viewer : null;
    const key = `${item.kind}:${item.id}:${actor?.type}:${actor?.id}`;
    if (actor && (item.kind === 'clip' || item.kind === 'flash')) {
      return (
        <SharedKnockPostCard
          key={key}
          kind={item.kind}
          id={item.id}
          viewer={actor}
        />
      );
    }
    return <SharedKnockItemCard key={key} item={item} viewer={actor} />;
  }
  return <ChatReactionCard id={payload.id} />;
}
