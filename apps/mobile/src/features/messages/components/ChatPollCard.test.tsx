import React from 'react';
import { SectionList, Text, TextInput } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChatPollVoter } from '@anticlock/contracts';
import { apiRequest } from '@/shared/api/client';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { ChatPollCard } from './ChatPollCard';
import { GroupButton } from './GroupChatUI';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@/shared/api/client', () => ({
  apiRequest: jest.fn(),
  ApiError: Error,
}));
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock('./ChatDetailsSheet', () => ({
  ChatDetailsSheet: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('./GroupChatUI', () => ({ GroupButton: () => null, GroupError: () => null }));

beforeEach(() => {
  jest.mocked(apiRequest).mockReset();
});

it('updates the selected choices and counts when voting in a group chat', async () => {
  jest.useFakeTimers();
  const viewer = { id: 'member', type: 'personal' } as const;
  const request = jest
    .mocked(apiRequest)
    .mockResolvedValueOnce({ counts: [2, 1], voterCount: 2, choices: [0] })
    .mockResolvedValueOnce({ counts: [2, 2], voterCount: 2, choices: [0, 1] })
    .mockResolvedValueOnce({ counts: [1, 2], voterCount: 2, choices: [1] });
  const client = new QueryClient();
  let tree!: Renderer.ReactTestRenderer;
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    jest.advanceTimersByTime(1);
  };
  const action = (label: string) =>
    tree.root
      .findAllByType(PressableScale)
      .find(node => node.props.accessibilityLabel === label);
  const path = '/v1/messages/polls/group/weekend/message-1';
  try {
    await act(async () => {
      tree = Renderer.create(
        <QueryClientProvider client={client}>
          <ChatPollCard
            poll={{
              kind: 'poll',
              question: 'Where should we meet?',
              options: ['Park', 'Cafe'],
              multiple: true,
            }}
            viewer={viewer}
            scope={{ type: 'group', conversationId: 'weekend' }}
            messageId="message-1"
          />
        </QueryClientProvider>,
      );
      await settle();
    });
    await act(settle);
    expect(request).toHaveBeenCalledWith(
      `${path}?profileId=member&profileType=personal`,
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(action('View votes')).toBeUndefined();
    expect(action('Add option')).toBeUndefined();
    expect(action('Park, 2 votes')!.props.accessibilityState.checked).toBe(
      true,
    );
    expect(action('Cafe, 1 vote')!.props.accessibilityState.checked).toBe(
      false,
    );
    await act(async () => {
      action('Cafe, 1 vote')!.props.onPress();
      await settle();
    });
    expect(request).toHaveBeenNthCalledWith(2, path, {
      method: 'PUT',
      body: JSON.stringify({ viewerProfile: viewer, choices: [0, 1] }),
    });
    expect(action('Cafe, 2 votes')!.props.accessibilityState.checked).toBe(
      true,
    );
    await act(async () => {
      action('Park, 2 votes')!.props.onPress();
      await settle();
    });
    expect(request).toHaveBeenNthCalledWith(3, path, {
      method: 'PUT',
      body: JSON.stringify({ viewerProfile: viewer, choices: [1] }),
    });
    expect(action('Park, 1 vote')!.props.accessibilityState.checked).toBe(
      false,
    );
    expect(action('Cafe, 2 votes')!.props.accessibilityState.checked).toBe(
      true,
    );
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});

it('appends an option and keeps existing votes and choice indexes', async () => {
  jest.useFakeTimers();
  const viewer = { id: 'author', type: 'personal' } as const;
  const poll = { kind: 'poll' as const, question: 'Where should we meet?', options: ['Park', 'Cafe'], multiple: false };
  const existing = { options: poll.options, canAddOptions: true, counts: [2, 1], voterCount: 3, choices: [0] };
  const request = jest.mocked(apiRequest)
    .mockResolvedValueOnce(existing)
    .mockResolvedValueOnce({ ...existing, options: [...existing.options, 'Library'], counts: [2, 1, 0], voters: [] });
  const client = new QueryClient();
  let tree!: Renderer.ReactTestRenderer;
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    jest.advanceTimersByTime(1);
  };
  const action = (label: string) => tree.root.findAllByType(PressableScale).find(node => node.props.accessibilityLabel === label);
  try {
    await act(async () => {
      tree = Renderer.create(
        <QueryClientProvider client={client}>
          <ChatPollCard poll={poll} viewer={viewer} scope={{ type: 'group', conversationId: 'weekend' }} messageId="message-1" />
        </QueryClientProvider>,
      );
      await settle();
    });
    await act(settle);
    await act(async () => action('Add option')!.props.onPress());
    const input = tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'New poll option')!;
    const save = () => tree.root.findAllByType(GroupButton).find(node => node.props.title === 'Add option')!;
    await act(async () => input.props.onChangeText(' park '));
    expect(save().props.disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => input.props.onChangeText(' Library '));
    expect(save().props.disabled).toBe(false);
    await act(async () => {
      save().props.onPress();
      await settle();
    });
    expect(request).toHaveBeenNthCalledWith(2, '/v1/messages/polls/group/weekend/message-1/options', {
      method: 'POST',
      body: JSON.stringify({ viewerProfile: viewer, option: 'Library' }),
    });
    expect(action('Park, 2 votes')!.props.accessibilityState.checked).toBe(true);
    expect(action('Library, 0 votes')).toBeDefined();
    await act(async () => action('View votes')!.props.onPress());
    expect(tree.root.findByType(SectionList).props.sections.map((section: { option: string }) => section.option))
      .toEqual(['Park', 'Cafe', 'Library']);
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});

it('previews voters by option and expands a long voter list without hiding vote times', async () => {
  jest.useFakeTimers();
  const viewer = { id: 'sam', type: 'personal' } as const;
  const votedAt = '2026-05-17T09:30:00.000Z';
  const voters: ChatPollVoter[] = [
    {
      profile: {
        ...viewer,
        displayName: 'Sam',
        avatarUrl: 'https://example.test/sam.jpg',
      },
      choices: [0, 1],
      votedAt,
    },
    {
      profile: {
        id: 'aria',
        type: 'personal',
        displayName: 'Aria',
        avatarUrl: 'https://example.test/aria.jpg',
      },
      choices: [0],
    },
    {
      profile: {
        id: 'remy',
        type: 'personal',
        displayName: 'Remy',
        avatarUrl: null,
      },
      choices: [0],
    },
    {
      profile: {
        id: 'jo',
        type: 'personal',
        displayName: 'Jo',
        avatarUrl: 'https://example.test/jo.jpg',
      },
      choices: [0],
    },
    {
      profile: {
        id: 'ani',
        type: 'personal',
        displayName: 'Ani',
        avatarUrl: 'https://example.test/ani.jpg',
      },
      choices: [0],
    },
    {
      profile: {
        id: 'dani',
        type: 'personal',
        displayName: 'Dani',
        avatarUrl: 'https://example.test/dani.jpg',
      },
      choices: [0],
    },
  ];
  jest.mocked(apiRequest).mockResolvedValueOnce({
    counts: [7, 1],
    voterCount: 7,
    choices: [0, 1],
    voters,
  });
  const client = new QueryClient();
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      tree = Renderer.create(
        <QueryClientProvider client={client}>
          <ChatPollCard
            poll={{
              kind: 'poll',
              question: 'Where should we meet?',
              options: ['Park', 'Cafe'],
              multiple: true,
            }}
            viewer={viewer}
            scope={{ type: 'group', conversationId: 'weekend' }}
            messageId="message-1"
          />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      jest.advanceTimersByTime(1);
    });

    const action = (label: string) =>
      tree.root
        .findAllByType(PressableScale)
        .find(node => node.props.accessibilityLabel === label)!;
    const previewUris = (label: string) =>
      action(label)
        .findAllByType(ProfileAvatar)
        .map(node => node.props.uri);
    expect(previewUris('Park, 7 votes')).toEqual(
      voters.slice(0, 3).map(voter => voter.profile.avatarUrl),
    );
    expect(previewUris('Cafe, 1 vote')).toEqual([voters[0].profile.avatarUrl]);

    await act(async () => action('View votes').props.onPress());
    const voteList = tree.root.findByType(SectionList);
    expect(voteList.props.sections).toEqual([
      expect.objectContaining({ option: 'Park', count: 7, data: voters.slice(0, 5) }),
      expect.objectContaining({ option: 'Cafe', count: 1, data: [voters[0]] }),
    ]);
    expect(
      voteList
        .findAllByType(ProfileAvatar)
        .some(node => node.props.uri === voters[3].profile.avatarUrl),
    ).toBe(true);
    expect(
      voteList
        .findAllByType(Text)
        .some(node => node.props.children === 'Sam (you)'),
    ).toBe(true);
    expect(
      voteList
        .findAllByType(Text)
        .some(node => node.props.accessibilityLabel?.startsWith('Last vote update ')),
    ).toBe(true);
    expect(voteList.findAllByType(Text).some(node => node.props.children === 'Top choice')).toBe(true);
    expect(
      voteList
        .findAllByType(Text)
        .some(node => node.props.children === '1 voter profile unavailable'),
    ).toBe(true);

    await act(async () => action('See all voters for Park').props.onPress());
    expect(voteList.props.sections[0].data).toEqual(voters);
    expect(action('Show fewer voters for Park').props.accessibilityState.expanded).toBe(true);

    await act(async () => action('Show fewer voters for Park').props.onPress());
    expect(voteList.props.sections[0].data).toEqual(voters.slice(0, 5));
    expect(apiRequest).toHaveBeenCalledTimes(1);
  } finally {
    act(() => tree?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});
