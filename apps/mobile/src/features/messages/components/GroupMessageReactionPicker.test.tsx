import React from 'react';
import { Modal, Platform, Text } from 'react-native';
import Renderer from 'react-test-renderer';
import { PressableScale } from '@/shared/components/PressableScale';
import { GroupMessageReactionBadges, GroupMessageReactionPicker } from './GroupMessageReactionPicker';
import { MessageEmojiSheet } from './MessageEmojiSheet';

jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => true }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('@/shared/components/IconButton', () => ({ IconButton: () => null }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('./MessageEmojiSheet', () => ({ MessageEmojiSheet: () => null, rememberMessageEmoji: jest.fn() }));

test('hands off to the catalog after dismissing the quick picker and selects only one reaction', () => {
  const select = jest.fn();
  let renderer!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    renderer = Renderer.create(<GroupMessageReactionPicker onSelect={select} onClose={jest.fn()} />);
  });
  const more = renderer.root.findAllByType(PressableScale)
    .find(choice => choice.props.accessibilityLabel === 'More reactions');
  expect(more).toBeDefined();
  Renderer.act(() => more?.props.onPress());
  if (Platform.OS === 'ios') {
    const quickPicker = renderer.root.findByType(Modal);
    expect(quickPicker.props.visible).toBe(false);
    expect(renderer.root.findAllByType(MessageEmojiSheet)).toHaveLength(0);
    Renderer.act(() => quickPicker.props.onDismiss());
  }
  const catalog = renderer.root.findByType(MessageEmojiSheet);
  expect(catalog.props.visible).toBe(true);
  Renderer.act(() => {
    catalog.props.onSelect('🧑🏾‍🚀');
    catalog.props.onSelect('❤️');
  });
  expect(select).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenCalledWith('U+1F9D1-U+1F3FE-U+200D-U+1F680');
  Renderer.act(() => renderer.unmount());
});

test('renders a stored Unicode reaction alongside legacy presets', () => {
  let renderer!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    renderer = Renderer.create(
      <GroupMessageReactionBadges
        onPress={jest.fn()}
        summary={{ counts: { love: 1, 'U+1F680': 2 }, viewerReaction: 'U+1F680' }}
      />,
    );
  });
  expect(renderer.root.findAllByType(Text).map(text => text.props.children)).toEqual(['❤️', '🚀', 2]);
  Renderer.act(() => renderer.unmount());
});

test('opens message info after dismissing the native reaction picker', () => {
  const onInfo = jest.fn();
  let renderer!: Renderer.ReactTestRenderer;
  Renderer.act(() => {
    renderer = Renderer.create(<GroupMessageReactionPicker onSelect={jest.fn()} onClose={jest.fn()} onInfo={onInfo} />);
  });
  const info = renderer.root.findAllByType(PressableScale)
    .find(choice => choice.findAllByType(Text).some(label => label.props.children === 'Message info'));
  expect(info).toBeDefined();
  Renderer.act(() => info?.props.onPress());
  if (Platform.OS === 'ios') {
    const modal = renderer.root.findByType(Modal);
    expect(modal.props.visible).toBe(false);
    expect(onInfo).not.toHaveBeenCalled();
    Renderer.act(() => modal.props.onDismiss());
  }
  expect(onInfo).toHaveBeenCalledTimes(1);
  Renderer.act(() => renderer.unmount());
});
