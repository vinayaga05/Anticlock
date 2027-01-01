import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Pressable, Switch, TextInput, View } from 'react-native';
import type { ChatRichPayload } from '@anticlock/contracts';
import { PressableScale } from '@/shared/components/PressableScale';
import { useRichAttachments } from './useRichAttachments';

const mockPickContact = jest.fn();
jest.mock('react-native-reanimated', () => require('@/test/componentMocks').reanimatedModule);
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);
jest.mock(
  '@/shared/components/PressableScale',
  () => require('@/test/componentMocks').pressableScaleModule,
);
jest.mock('@/shared/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock('./chatRichModel', () => ({
  pickChatContact: () => mockPickContact(),
}));
jest.mock('./components/GroupChatUI', () => {
  const { Pressable, Text } = require('react-native');
  return {
    GroupButton: ({ title, onPress, disabled }: any) => (
      <Pressable
        accessibilityLabel={title}
        onPress={onPress}
        disabled={disabled}
      >
        <Text>{title}</Text>
      </Pressable>
    ),
    GroupError: ({ message }: any) => <Text>{message}</Text>,
  };
});

function Probe({ onSelect }: { onSelect: (payload: ChatRichPayload) => void }) {
  const { actions, picker } = useRichAttachments({ onSelect });
  return (
    <View>
      <Pressable
        onPress={actions.find(action => action.title === 'Contact')!.onPress}
        accessibilityLabel="Contact option"
      />
      <Pressable
        onPress={actions.find(action => action.title === 'Poll')!.onPress}
        accessibilityLabel="Poll option"
      />
      {picker}
    </View>
  );
}

it('shares only the contact fields explicitly selected in the preview', async () => {
  const onSelect = jest.fn();
  mockPickContact.mockResolvedValue({
    displayName: 'Fixture Contact',
    phones: ['+1 555 0104', '+1 555 0105'],
    emails: ['fixture@example.com'],
  });
  let tree!: Renderer.ReactTestRenderer;
  try {
    act(() => {
      tree = Renderer.create(<Probe onSelect={onSelect} />);
    });
    const button = (label: string) =>
      tree.root.findAll(node =>
        node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
      )[0]!;
    act(() => button('Contact option').props.onPress());
    await act(async () => {
      await button('Choose a contact').props.onPress();
    });
    expect(button('Add to message').props.disabled).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
    const selected = tree.root
      .findAllByType(PressableScale)
      .find(
        node => node.props.accessibilityLabel === 'Email fixture@example.com',
      )!;
    act(() => selected.props.onPress());
    act(() => button('Add to message').props.onPress());
    expect(onSelect).toHaveBeenCalledWith({
      kind: 'contact',
      displayName: 'Fixture Contact',
      phones: [],
      emails: ['fixture@example.com'],
    });
  } finally {
    act(() => tree?.unmount());
  }
});

it('creates a multiple-answer poll after duplicate options are corrected', () => {
  const onSelect = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  try {
    act(() => { tree = Renderer.create(<Probe onSelect={onSelect} />); });
    const button = (label: string) => tree.root.findAll(node =>
      node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
    )[0]!;
    const enter = (label: string, value: string) => act(() => {
      tree.root.findAllByType(TextInput)
        .find(node => node.props.accessibilityLabel === label)!.props.onChangeText(value);
    });
    act(() => button('Poll option').props.onPress());
    expect(button('Add poll').props.disabled).toBe(true);
    enter('Question', 'Where should we meet?');
    enter('Option 1', 'Park');
    enter('Option 2', 'park');
    act(() => button('Add poll').props.onPress());
    expect(onSelect).not.toHaveBeenCalled();
    expect(tree.root.findAllByProps({ children: 'Enter a different answer for each option.' }).length).toBeGreaterThan(0);
    enter('Option 2', 'Cafe');
    act(() => tree.root.findByType(Switch).props.onValueChange(true));
    act(() => button('Add poll').props.onPress());
    expect(onSelect).toHaveBeenCalledWith({
      kind: 'poll', question: 'Where should we meet?', options: ['Park', 'Cafe'], multiple: true,
    });
  } finally {
    act(() => tree?.unmount());
  }
});
