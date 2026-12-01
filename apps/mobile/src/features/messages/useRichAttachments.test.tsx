import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Pressable, View } from 'react-native';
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
        onPress={actions[0]!.onPress}
        accessibilityLabel="Contact option"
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
