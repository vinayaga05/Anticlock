import React from 'react';
import Renderer from 'react-test-renderer';
import { Text, TextInput } from 'react-native';
import { MessageEmojiSheet, rememberMessageEmoji } from './MessageEmojiSheet';

const mockStorage = new Map<string, string>();
jest.mock('@/shared/services/storage', () => ({
  storage: {
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
  },
}));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/AppIcon',
  () => require('@/test/componentMocks').appIconModule,
);
jest.mock('@/shared/components/IconButton', () => ({
  IconButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => {
    const { Pressable: NativePressable } = require('react-native');
    return (
      <NativePressable
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
      />
    );
  },
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => true }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native/Libraries/Modal/Modal', () => ({
  __esModule: true,
  default: ({
    children,
    visible,
  }: {
    children: React.ReactNode;
    visible: boolean;
  }) => (visible ? children : null),
}));
jest.mock('../emojiCatalog', () => {
  const toned = { emoji: '👋🏽', name: 'waving hand: medium skin tone' };
  const people = [{ emoji: '👋', name: 'waving hand', variants: [toned] }];
  const animals = [{ emoji: '🦦', name: 'otter' }];
  const all = [...people, ...animals, toned];
  return {
    EMOJI_CATEGORIES: [
      { id: 'people', label: 'Smileys & people' },
      { id: 'animals', label: 'Animals & nature' },
    ],
    getEmoji: (emoji: string) => all.find(item => item.emoji === emoji),
    getEmojiCategory: (category: string) =>
      category === 'animals' ? animals : people,
    searchEmoji: (query: string) =>
      all.filter(item => item.name.includes(query.toLowerCase())),
  };
});

let tree: Renderer.ReactTestRenderer;

function pressable(label: string) {
  return tree.root.findAll(
    item =>
      item.props.accessibilityLabel === label &&
      typeof item.props.onPress === 'function',
  )[0];
}

function search(query: string) {
  Renderer.act(() => tree.root.findByType(TextInput).props.onChangeText(query));
}

beforeEach(() => mockStorage.clear());
afterEach(() => Renderer.act(() => tree?.unmount()));

it('searches other categories while keeping the intended emoji selected only once', () => {
  const onSelect = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(
      <MessageEmojiSheet visible onClose={jest.fn()} onSelect={onSelect} />,
    );
  });

  expect(pressable('Thumbs up')).toBeDefined();
  search('otter');
  expect(pressable('waving hand')).toBeUndefined();
  expect(pressable('otter')).toBeDefined();
  Renderer.act(() => {
    pressable('otter')?.props.onPress();
    pressable('otter')?.props.onPress();
  });
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledWith('🦦');
});

it('clears an empty search and removes a selected reaction without recording new usage', () => {
  const onSelect = jest.fn();
  Renderer.act(() => {
    tree = Renderer.create(
      <MessageEmojiSheet
        visible
        onClose={jest.fn()}
        onSelect={onSelect}
        selectedEmoji="👍"
      />,
    );
  });

  search('nonexistent emoji');
  expect(
    tree.root
      .findAllByType(Text)
      .some(item => item.props.children === 'No matching emoji'),
  ).toBe(true);
  Renderer.act(() => pressable('Clear emoji search')?.props.onPress());
  const thumbsUp = pressable('Remove Thumbs up reaction');
  expect(thumbsUp?.props.accessibilityState.selected).toBe(true);
  Renderer.act(() => thumbsUp?.props.onPress());
  expect(onSelect).toHaveBeenCalledWith('👍');
  expect(mockStorage.size).toBe(0);
});

it('offers skin tone variants, returns to the emoji grid, and shows recorded usage on reopening', () => {
  const onSelect = jest.fn();
  const onClose = jest.fn();
  const picker = (visible: boolean) => (
    <MessageEmojiSheet
      visible={visible}
      onClose={onClose}
      onSelect={onSelect}
    />
  );
  rememberMessageEmoji('🦦');
  Renderer.act(() => {
    tree = Renderer.create(picker(true));
  });

  expect(
    tree.root
      .findAllByType(Text)
      .some(item => item.props.children === 'Frequently used'),
  ).toBe(true);
  expect(pressable('otter')).toBeDefined();
  Renderer.act(() => pressable('waving hand')?.props.onLongPress());
  expect(pressable('waving hand: medium skin tone')).toBeDefined();
  Renderer.act(() => pressable('Back to emoji')?.props.onPress());
  expect(onClose).not.toHaveBeenCalled();

  Renderer.act(() =>
    pressable('waving hand')?.props.onAccessibilityAction({
      nativeEvent: { actionName: 'showTones' },
    }),
  );
  Renderer.act(() =>
    pressable('waving hand: medium skin tone')?.props.onPress(),
  );
  expect(onSelect).toHaveBeenCalledWith('👋🏽');

  Renderer.act(() => tree.update(picker(false)));
  Renderer.act(() => tree.update(picker(true)));
  expect(pressable('waving hand: medium skin tone')).toBeDefined();
  Renderer.act(() => pressable('Animals & nature')?.props.onPress());
  expect(pressable('Animals & nature')?.props.accessibilityState.selected).toBe(
    true,
  );
  expect(pressable('waving hand')).toBeUndefined();
  expect(pressable('otter')).toBeDefined();
});
