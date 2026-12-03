import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { Platform } from 'react-native';
import { PressableScale } from '@/shared/components/PressableScale';
import { DirectMessageReactionPicker, directMessageReactions } from './DirectMessageReactionPicker';
import { MessageEmojiSheet } from './MessageEmojiSheet';

const mockSchedule = jest.fn();
let mockCapability = true;
let mockMessage = { type: 'regular', own_reactions: [] as { type: string }[] };
jest.mock('stream-chat-react-native', () => ({
  useOwnCapabilitiesContext: () => ({ sendReaction: mockCapability }),
  useMessageContext: () => ({ message: mockMessage }),
  scheduleActionOnClose: (action: () => void) => mockSchedule(action),
  reactionData: [
    { type: 'haha', isMain: true, Icon: () => null },
    { type: 'U+1F60E', Icon: () => null },
  ],
}));
jest.mock('./MessageEmojiSheet', () => ({ MessageEmojiSheet: () => null, rememberMessageEmoji: jest.fn() }));
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);

beforeEach(() => {
  mockSchedule.mockReset();
  mockCapability = true;
  mockMessage = { type: 'regular', own_reactions: [] };
});

test('exposes six quick choices while retaining previously stored Stream emoji types', () => {
  expect(directMessageReactions.filter(reaction => reaction.isMain).map(reaction => reaction.type))
    .toEqual(['like', 'love', 'laugh', 'wow', 'sad', 'thanks']);
  expect(directMessageReactions.some(reaction => reaction.type === 'haha')).toBe(true);
  expect(directMessageReactions.some(reaction => reaction.type === 'U+1F60E')).toBe(true);
});

test('queues one action after dismissal and removes a selected legacy reaction by its stored type', () => {
  mockMessage.own_reactions = [{ type: 'haha' }];
  const dismissOverlay = jest.fn();
  const handleReaction = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <DirectMessageReactionPicker dismissOverlay={dismissOverlay} handleReaction={handleReaction} supportedReactions={directMessageReactions} />,
    );
  });
  const removeLaugh = renderer.root.findAllByType(PressableScale)
    .find(choice => choice.props.accessibilityLabel === 'Remove Laughing reaction');
  expect(removeLaugh?.props.accessibilityState.selected).toBe(true);
  ReactTestRenderer.act(() => {
    removeLaugh?.props.onPress();
    removeLaugh?.props.onPress();
  });
  expect(dismissOverlay).toHaveBeenCalledTimes(1);
  expect(mockSchedule).toHaveBeenCalledTimes(1);
  expect(handleReaction).not.toHaveBeenCalled();
  mockSchedule.mock.calls[0][0]();
  expect(handleReaction).toHaveBeenCalledWith('haha');
  ReactTestRenderer.act(() => renderer.unmount());
});

test.each([
  { emoji: '🙏', expectedType: 'thanks', existingType: undefined },
  { emoji: '🧑🏽‍🚀', expectedType: 'U+1F9D1-U+1F3FD-U+200D-U+1F680', existingType: undefined },
  { emoji: '❤️', expectedType: 'U+2764', existingType: 'U+2764' },
])('selects $emoji from the full emoji picker using the correct reaction type', ({ emoji, expectedType, existingType }) => {
  if (existingType) mockMessage.own_reactions = [{ type: existingType }];
  const handleReaction = jest.fn();
  mockSchedule.mockImplementation((action: () => void) => action());
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <DirectMessageReactionPicker dismissOverlay={jest.fn()} handleReaction={handleReaction} supportedReactions={directMessageReactions} />,
    );
  });
  const more = renderer.root.findAllByType(PressableScale)
    .find(choice => choice.props.accessibilityLabel === 'Open full emoji picker');
  ReactTestRenderer.act(() => more?.props.onPress());
  const sheet = renderer.root.findByType(MessageEmojiSheet);
  expect(sheet.props.visible).toBe(true);
  if (existingType) expect(sheet.props.selectedEmoji).toBe(emoji);
  ReactTestRenderer.act(() => sheet.props.onSelect(emoji));
  expect(sheet.props.visible).toBe(false);
  if (Platform.OS === 'ios') {
    expect(handleReaction).not.toHaveBeenCalled();
    ReactTestRenderer.act(() => sheet.props.onDismiss());
  }
  expect(handleReaction).toHaveBeenCalledWith(expectedType);
  if (!existingType) expect(directMessageReactions.some(reaction => reaction.type === expectedType)).toBe(true);
  ReactTestRenderer.act(() => renderer.unmount());
});

test.each(['system', 'deleted', 'regular'] as const)('hides the picker for %s messages without reaction access', type => {
  mockMessage.type = type;
  mockCapability = type !== 'regular';
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(
      <DirectMessageReactionPicker dismissOverlay={jest.fn()} handleReaction={jest.fn()} supportedReactions={directMessageReactions} />,
    );
  });
  expect(renderer.toJSON()).toBeNull();
  ReactTestRenderer.act(() => renderer.unmount());
});
