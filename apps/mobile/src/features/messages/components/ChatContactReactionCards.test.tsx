import React from 'react';
import { Image, Text } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { PressableScale } from '@/shared/components/PressableScale';
import { ChatContactCard, ChatReactionCard } from './ChatContactReactionCards';
import { ChatDetailsSheet } from './ChatDetailsSheet';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@/shared/hooks/useTheme', () => require('@/test/componentMocks').themeModule);
jest.mock('@/shared/components/AppIcon', () => require('@/test/componentMocks').appIconModule);
jest.mock('@/shared/components/PressableScale', () => require('@/test/componentMocks').pressableScaleModule);
jest.mock('@/shared/publishing/ProfileAvatar', () => ({ ProfileAvatar: () => null }));
jest.mock('./ChatDetailsSheet', () => ({ ChatDetailsSheet: ({ children }: React.PropsWithChildren) => children }));
jest.mock('../chatRichModel', () => ({
  chatCatalog: [{
    id: 'gif-wave', kind: 'gif', title: 'Hello', source: { uri: 'fixture-wave.gif' },
    foreground: '#101748', background: '#E8E2FF',
  }],
}));

it('opens every shared field in contact details from the compact message', () => {
  const contact = {
    kind: 'contact' as const,
    displayName: 'Asha Sample',
    phones: ['+1 555 0101', '+1 555 0102'],
    emails: ['asha@example.test'],
  };
  let tree!: Renderer.ReactTestRenderer;
  act(() => { tree = Renderer.create(<ChatContactCard contact={contact} />); });
  const selectableText = () => tree.root.findAllByType(Text).filter(text => text.props.selectable).map(text => text.props.children);
  try {
    expect(selectableText()).toEqual([]);
    const action = tree.root.findByType(PressableScale);
    expect(action.props.accessibilityLabel).toBe('View contact for Asha Sample');
    act(() => action.props.onPress());
    const details = tree.root.findByType(ChatDetailsSheet);
    expect(selectableText()).toEqual([...contact.phones, ...contact.emails]);
    act(() => details.props.onClose());
    expect(selectableText()).toEqual([]);
  } finally {
    act(() => tree.unmount());
  }
});

it('starts and pauses the GIF from its in-chat poster', () => {
  let tree!: Renderer.ReactTestRenderer;
  act(() => { tree = Renderer.create(<ChatReactionCard id="gif-wave" />); });
  const action = () => tree.root.findByType(PressableScale);
  try {
    expect(action().props.accessibilityLabel).toBe('Play Hello GIF');
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    act(() => action().props.onPress());
    expect(action().props.accessibilityLabel).toBe('Pause Hello GIF');
    expect(tree.root.findByType(Image).props.source).toEqual({ uri: 'fixture-wave.gif' });
    act(() => action().props.onPress());
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
  } finally {
    act(() => tree.unmount());
  }
});
